import { useState, useEffect, useRef, useMemo } from "react";
import { useToast } from "../context/useToast.js";
import { CONTENT_GRID } from "../components/content/contentGrid.js";

import {
  getContent,
  createContent,
  uploadFile,
  updateContent,
  deleteContent,
} from "../api/content";

import ConfirmDeleteModal from "../components/modals/ConfirmDeleteModal.jsx";
import AppsPickerModal from "../apps/AppsPickerModal.jsx";
import WeatherSettingsScreen from "../apps/appModals/weather-modal.jsx";
import ClockSettingsScreen from "../apps/appModals/clock-modal.jsx";
import RssSettingsScreen from "../apps/appModals/rss-modal.jsx";
import AnnouncementsSettingsScreen from "../apps/appModals/announcements-modal.jsx";
import ContentPageToolbar from "../components/content/ContentPageToolbar.jsx";
import ContentDetailsPanel from "../components/content/ContentDetailsPanel.jsx";
import UploadProgressModal from "../components/modals/UploadProgressModal.jsx";
import { checkFile, warmUpContentCheck } from "../utils/content/contentCheck.js";
import ContentSearchInput from "../components/content/ContentSearchInput.jsx";
import ContentActionButtons from "../components/content/ContentActionButtons.jsx";
import RefreshButton from "../components/ui/RefreshButton.jsx";
import ContentEmptyState from "../components/content/ContentEmptyState.jsx";
import SelectableContentTile from "../components/content/SelectableContentTile.jsx";
import SkeletonGrid from "../components/loading/SkeletonGrid.jsx";
import ScrollBox from "../components/layout/ScrollBox.jsx";
import ScrollToTopButton from "../components/layout/ScrollToTopButton.jsx";
import { SCROLL_TOP_EVENT } from "../components/layout/scrollTop.js";
import { getVideoDurationMs } from "../utils/content/getVideoDuration.js";
import { pluralizeCount } from "../utils/format/pluralize.js";
import { useToggleSet } from "../hooks/useToggleSet.js";
import { useCompactLayout } from "../hooks/useCompactLayout.js";
import {
  MAX_CONTENT_NAME,
  MAX_IMAGES,
  MAX_IMAGE_FILE_BYTES,
  MAX_IMAGE_MEGAPIXELS,
  MAX_VIDEO_BYTES,
  MAX_VIDEO_FILE_BYTES,
  formatMB,
} from "../utils/validation/limits.js";
import { readImageSize } from "../utils/content/imageSize.js";

// The quota numbers (utils/validation/limits.js) are a pre-upload UX check only — avoid
// wasting a Cloudinary upload on something already known to be rejected. The
// real enforcement is the backend.

// Bottom third of the cap = normal, middle third = amber, top third = red —
// same banding applied to images (count-based, max 30) and video
// (byte-based, max 150MB), so both read the same way at a glance.
function quotaColorClass(value, max) {
  if (value >= (max * 2) / 3) return "text-accent-red";
  if (value >= max / 3) return "text-accent-amber";
  return "text-text-muted";
}

function Content() {
  const toast = useToast();
  const [content, setContent] = useState([]);
  const [loading, setLoading] = useState(true);
  const gridScrollRef = useRef(null);
  // Tapping the Media tab on a phone while on this page scrolls the grid back to the top.
  useEffect(() => {
    const toTop = () => gridScrollRef.current?.scrollTo({ top: 0, behavior: "smooth" });
    window.addEventListener(SCROLL_TOP_EVENT, toTop);
    return () => window.removeEventListener(SCROLL_TOP_EVENT, toTop);
  }, []);
  // A narrow tablet (768px with the side navbar open): search, refresh, filter
  // and sort shrink to icons, each staying in its own place.
  const pageRef = useRef(null);
  const compact = useCompactLayout(pageRef);

  // bulk selection (checkbox-tick, for multi-item actions)
  const [checkedIds, { toggle: toggleChecked, toggleAll: toggleCheckedAll, setSet: setCheckedIds }] =
    useToggleSet();

  // single-item inspector (click the card body to open)
  const [inspectedId, setInspectedId] = useState(null);
  const [panelDock, setPanelDock] = useState({ side: "right", left: 0 });

  // filter/sort/search
  const [search, setSearch] = useState("");
  const [filterType, setFilterType] = useState("all");
  const [sortBy, setSortBy] = useState("recent");

  // upload
  const [uploadState, setUploadState] = useState(null); // { fileName, isVideo, progress, done } | null
  const fileInputRef = useRef(null);
  const abortControllerRef = useRef(null);

  // delete confirmations
  const [deleteConfirmOpen, setDeleteConfirmOpen] = useState(false); // bulk
  const [appsPickerOpen, setAppsPickerOpen] = useState(false);
  const [weatherSettingsOpen, setWeatherSettingsOpen] = useState(false);
  // The existing Content row being edited (set when the pencil icon is
  // clicked on an already-saved Weather app tile) — null means the modal
  // is creating a brand new one instead (opened via "Add an App").
  const [weatherEditTarget, setWeatherEditTarget] = useState(null);
  const [clockSettingsOpen, setClockSettingsOpen] = useState(false);
  const [clockEditTarget, setClockEditTarget] = useState(null);
  const [rssSettingsOpen, setRssSettingsOpen] = useState(false);
  const [rssEditTarget, setRssEditTarget] = useState(null);
  const [announcementsSettingsOpen, setAnnouncementsSettingsOpen] = useState(false);
  const [announcementsEditTarget, setAnnouncementsEditTarget] = useState(null);
  // True only while the currently-open app modal was reached via the Apps
  // Picker ("Add an App" -> pick one) — closing it should go back to the
  // picker, not straight to the Content page. Opened via an existing
  // tile's "Edit app settings" instead, this stays false and closing just
  // closes, same as before.
  const [reopenPickerOnClose, setReopenPickerOnClose] = useState(false);
  const [singleDeleteTarget, setSingleDeleteTarget] = useState(null); // from inspector

  // Pencil icon on any tile (image/video/app) opens the same Details panel
  // — name + duration are edited there for all types, including apps. The
  // panel itself shows an extra "Edit app settings" button, app-only, that
  // calls openAppSettingsModal below for the app-specific fields (location,
  // refresh interval, etc.) that don't belong in the generic panel.
  // Desktop: the details panel opens on the side away from the clicked tile, so
  // the tile is never hidden under it. `left` is where the page's tiles start
  // (after the side navbar), for a panel docked on the left.
  function handleTileEdit(item, tileRect) {
    const page = pageRef.current?.getBoundingClientRect();
    if (page && tileRect) {
      const tileMid = tileRect.left + tileRect.width / 2;
      const pageMid = page.left + page.width / 2;
      setPanelDock({ side: tileMid > pageMid ? "left" : "right", left: page.left });
    }
    setInspectedId(item._id);
  }

  function openAppSettingsModal(item) {
    // Weather is currently the only app with a settings screen — rows
    // saved before `appType` was added to configBlob don't have it yet, so
    // fall back to the old "range" field (only Weather's configBlob ever
    // had one) rather than require every pre-existing row to be re-saved.
    const isWeather =
      item.configBlob?.appType === "weather" || item.configBlob?.range !== undefined;

    // Opened from an existing tile's pencil icon, not the Apps Picker —
    // closing this one should just close, never reopen the picker.
    setReopenPickerOnClose(false);

    if (isWeather) {
      setWeatherEditTarget(item);
      setWeatherSettingsOpen(true);
    } else if (item.configBlob?.appType === "clock") {
      setClockEditTarget(item);
      setClockSettingsOpen(true);
    } else if (item.configBlob?.appType === "rss") {
      setRssEditTarget(item);
      setRssSettingsOpen(true);
    } else if (item.configBlob?.appType === "announcements") {
      setAnnouncementsEditTarget(item);
      setAnnouncementsSettingsOpen(true);
    } else {
      console.log("No settings screen built yet for this app:", item.name);
    }
  }

  // Wraps a modal's own setOpen(bool) setter — on close, reopens the Apps
  // Picker if this modal was reached through it (reopenPickerOnClose),
  // instead of just closing down to the Content page.
  function appModalOpenChange(setOpen) {
    return (open) => {
      setOpen(open);
      if (!open && reopenPickerOnClose) {
        setReopenPickerOnClose(false);
        setAppsPickerOpen(true);
      }
    };
  }

  useEffect(() => {
    fetchContent();
  }, []);

  async function fetchContent() {
    const data = await getContent();
    setContent(data);
    setLoading(false);

    const validIds = new Set(data.map((item) => item._id));
    setCheckedIds((prev) => {
      const next = new Set([...prev].filter((id) => validIds.has(id)));
      return next.size === prev.size ? prev : next;
    });
  }

  async function handleFileSelected(e) {
    const selectedFiles = Array.from(e.target.files);
    e.target.value = ""; // reset so re-selecting the same file(s) re-fires onChange
    if (selectedFiles.length === 0) return;

    const validFiles = selectedFiles.filter(
      (f) => f.type.startsWith("image/") || f.type.startsWith("video/"),
    );
    if (validFiles.length === 0) {
      alert("Only image or video files are allowed.");
      return;
    }

    // Running totals across this batch, starting from what's already saved
    // — checked against each file *before* it's uploaded, so a file that
    // would be rejected never reaches Cloudinary at all.
    let imagesQueued = content.filter((c) => c.type === "image").length;
    let videoBytesQueued = content
      .filter((c) => c.type === "video")
      .reduce((sum, c) => sum + (c.sizeBytes || 0), 0);

    for (let i = 0; i < validFiles.length; i++) {
      const selectedFile = validFiles[i];
      const isVideo = selectedFile.type.startsWith("video");

      // Per-file limits (Cloudinary free plan), before the progress bar starts.
      let fileError = null;
      if (!isVideo && selectedFile.size > MAX_IMAGE_FILE_BYTES) {
        fileError = "Images must be under 10 MB";
      } else if (isVideo && selectedFile.size > MAX_VIDEO_FILE_BYTES) {
        fileError = "Videos must be under 100 MB";
      } else if (!isVideo) {
        const dims = await readImageSize(selectedFile);
        if (dims && dims.width * dims.height > MAX_IMAGE_MEGAPIXELS * 1_000_000) {
          fileError = `Image is too large (max ${MAX_IMAGE_MEGAPIXELS} megapixels)`;
        }
      }
      if (fileError) {
        setUploadState({
          fileName: selectedFile.name,
          isVideo,
          progress: 0,
          done: false,
          error: fileError,
          queueIndex: i + 1,
          queueTotal: validFiles.length,
        });
        return;
      }

      if (!isVideo && imagesQueued >= MAX_IMAGES) {
        setUploadState({
          fileName: selectedFile.name,
          isVideo,
          progress: 0,
          done: false,
          error: `Image limit reached (${MAX_IMAGES} max)`,
          queueIndex: i + 1,
          queueTotal: validFiles.length,
        });
        return;
      }

      if (isVideo && videoBytesQueued + selectedFile.size > MAX_VIDEO_BYTES) {
        setUploadState({
          fileName: selectedFile.name,
          isVideo,
          progress: 0,
          done: false,
          error: "Video storage limit reached (150MB max)",
          queueIndex: i + 1,
          queueTotal: validFiles.length,
        });
        return;
      }

      // First the free check in the browser (a quick model that looks for inappropriate content); Cancel works
      // during it too. A file that fails the check never leaves the user's device.
      const controller = new AbortController();
      abortControllerRef.current = controller;
      setUploadState({
        fileName: selectedFile.name,
        isVideo,
        progress: 0,
        done: false,
        checking: true,
        queueIndex: i + 1,
        queueTotal: validFiles.length,
      });
      try {
        const check = await checkFile(selectedFile, { signal: controller.signal });
        if (check.blocked) {
          setUploadState((s) =>
            s
              ? {
                  ...s,
                  checking: false,
                  error: `"${selectedFile.name}": This file doesn't meet our content rules and can't be uploaded.`,
                }
              : s,
          );
          return;
        }
      } catch {
        setUploadState(null); // cancelled while it was being checked
        return;
      }
      setUploadState((s) => (s ? { ...s, checking: false } : s));

      try {
        const uploadResult = await uploadFile(selectedFile, {
          onProgress: (progress) =>
            setUploadState((s) => (s ? { ...s, progress } : s)),
          signal: controller.signal,
        });

        const name = selectedFile.name.replace(/\.[^/.]+$/, "").slice(0, MAX_CONTENT_NAME);
        const durationInMillis = isVideo
          ? await getVideoDurationMs(selectedFile).catch(() => undefined)
          : undefined;

        const created = await createContent({
          name,
          type: isVideo ? "video" : "image",
          mediaUrl: uploadResult.url,
          thumbnailUrl: uploadResult.thumbnailUrl,
          sizeBytes: uploadResult.bytes,
          ...(durationInMillis && { durationInMillis }),
        });

        // createContent resolves (doesn't throw) on a quota rejection too —
        // apiFetch returns the JSON body regardless of status code, so an
        // error here looks like { message: "..." } with no _id, same
        // convention used elsewhere in this app.
        if (!created?._id) {
          setUploadState((s) =>
            s
              ? {
                  ...s,
                  error:
                    created?.message ||
                    `Upload failed for "${selectedFile.name}". Please try again.`,
                }
              : s,
          );
          return;
        }

        if (isVideo) {
          videoBytesQueued += uploadResult.bytes || 0;
        } else {
          imagesQueued += 1;
        }

        fetchContent();

        const isLast = i === validFiles.length - 1;
        if (isLast) {
          setUploadState((s) => (s ? { ...s, progress: 100, done: true } : s));
          toast(validFiles.length > 1 ? `Uploaded ${validFiles.length} files` : "Uploaded");
        }
      } catch (err) {
        if (err.name === "AbortError") {
          setUploadState(null);
        } else {
          setUploadState((s) =>
            s
              ? {
                  ...s,
                  error: `Upload failed for "${selectedFile.name}". Please try again.`,
                }
              : s,
          );
        }
        return;
      }
    }
  }

  function handleCancelUpload() {
    abortControllerRef.current?.abort();
  }

  async function handleSaveItem(id, data) {
    await updateContent(id, data);
    setInspectedId(null);
    fetchContent();
    toast("Saved");
  }

  async function handleConfirmSingleDelete() {
    await deleteContent(singleDeleteTarget._id);
    setContent((prev) =>
      prev.filter((item) => item._id !== singleDeleteTarget._id),
    );
    setSingleDeleteTarget(null);
    setInspectedId(null);
    toast("Deleted");
  }

  async function handleBulkDeleteContent() {
    const count = checkedIds.size;
    await Promise.all(Array.from(checkedIds).map((id) => deleteContent(id)));
    setContent((prev) => prev.filter((item) => !checkedIds.has(item._id)));
    setCheckedIds(new Set());
    setDeleteConfirmOpen(false);
    toast(count === 1 ? "Deleted" : `Deleted ${count} items`);
  }

  function toggleSelectAll() {
    setInspectedId(null);
    toggleCheckedAll(visibleContent.map((item) => item._id));
  }

  function toggleSelect(id, e) {
    e?.stopPropagation();
    setInspectedId(null); // selecting and the details panel never go together
    toggleChecked(id);
  }

  function openFilePicker() {
    warmUpContentCheck(); // start loading the content check while the user picks a file
    fileInputRef.current.click();
  }

  const counts = useMemo(
    () => ({
      all: content.length,
      image: content.filter((c) => c.type === "image").length,
      video: content.filter((c) => c.type === "video").length,
      app: content.filter((c) => c.type === "app").length,
      videoBytes: content
        .filter((c) => c.type === "video")
        .reduce((sum, c) => sum + (c.sizeBytes || 0), 0),
    }),
    [content],
  );

  const visibleContent = useMemo(() => {
    let list = content;
    if (filterType !== "all") {
      list = list.filter((item) => item.type === filterType);
    }
    if (search.trim()) {
      const q = search.trim().toLowerCase();
      list = list.filter((item) => item.name.toLowerCase().includes(q));
    }
    list = [...list];
    if (sortBy === "name") {
      list.sort((a, b) => a.name.localeCompare(b.name));
    } else {
      // Last edited first (a new item counts as edited when it is created).
      list.sort(
        (a, b) =>
          new Date(b.updatedAt || b.createdAt || 0) - new Date(a.updatedAt || a.createdAt || 0),
      );
    }
    return list;
  }, [content, filterType, search, sortBy]);

  const inspectedItem = content.find((item) => item._id === inspectedId);

  return (
    // 88px = Layout's header (h-14 = 56px) + ScrollBox page padding (p-4 =
    // 32px). A definite height (not h-full) is required here because Radix's
    // ScrollArea viewport doesn't stretch its content to 100% height, so a
    // percentage height on this root wouldn't resolve — needed so the nested
    // ScrollBox below can scroll just the grid, not the whole page.
    <div ref={pageRef} className="max-w-7xl mx-auto h-[calc(100dvh-88px-3.5rem-env(safe-area-inset-bottom))] md:h-[calc(100dvh-88px)] flex flex-col">
      <input
        ref={fileInputRef}
        type="file"
        accept="image/*,video/*"
        multiple
        onChange={handleFileSelected}
        className="hidden"
      />

      {/* fixed header: stays put, only the grid below scrolls (nested ScrollBox).
          pr-4 matches the grid's own scrollbar gutter (ScrollBox below) — but
          only when the Details panel is closed. With it open, the panel's own
          border is the row's real right edge, not the grid's scrollbar. */}
      <div className="flex-shrink-0">
        {/* row 1: title + count + quota (left, two lines), search (right,
            vertically centered against the full left column via items-center) */}
        <div className="flex items-start md:items-center justify-between gap-4 mb-3">
          <div className="flex flex-col gap-1 min-w-0 md:flex-shrink-0">
            <div className="flex items-baseline gap-2 min-w-0">
              <h1 className="text-text-primary text-xl font-bold whitespace-nowrap">
                All content
              </h1>
              <span className="text-text-muted text-sm whitespace-nowrap">
                {pluralizeCount(visibleContent.length, "item")}
              </span>
            </div>
            {/* Each part stays whole; on a phone the line breaks between parts. */}
            <p className="hidden md:flex text-text-muted text-xs m-0 flex-wrap gap-x-1.5">
              <span className="whitespace-nowrap">
                <span className={quotaColorClass(counts.image, MAX_IMAGES)}>
                  {counts.image}
                </span>
                /{MAX_IMAGES} images
              </span>
              <span className="whitespace-nowrap">
                <span className="mr-1.5">·</span>
                <span className={quotaColorClass(counts.videoBytes, MAX_VIDEO_BYTES)}>
                  <span className="sm:hidden">{formatMB(counts.videoBytes).replace("MB", "")}</span>
                  <span className="hidden sm:inline">{formatMB(counts.videoBytes)}</span>
                </span>
                {/* Phones: "11.3/150 video" (no MB) so the line fits on one row. */}
                <span className="sm:hidden">/{MAX_VIDEO_BYTES / (1024 * 1024)}</span>
                <span className="hidden sm:inline">/{formatMB(MAX_VIDEO_BYTES)}</span> video
              </span>
              <span className="whitespace-nowrap">
                <span className="mr-1.5">·</span>
                {counts.app} apps
              </span>
            </p>
          </div>

          <div className="flex items-center justify-end gap-2 flex-none md:flex-1 md:min-w-0">
            {compact ? (
              <div className="flex-1 min-w-0 flex justify-end">
                <ContentSearchInput
                  compact
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                />
              </div>
            ) : (
              <ContentSearchInput
                only="desktop"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
              />
            )}
            <RefreshButton onRefresh={fetchContent} />
          </div>
        </div>

        {/* row 2: select all / delete (left), upload / filter / sort (right) */}
        <ContentPageToolbar
          checkedCount={checkedIds.size}
          totalCount={visibleContent.length}
          onToggleAll={toggleSelectAll}
          onDelete={() => setDeleteConfirmOpen(true)}
          counts={counts}
          filterValue={filterType}
          onFilterChange={setFilterType}
          sortValue={sortBy}
          onSortChange={setSortBy}
          compact={compact}
          mobileSearch={
            <ContentSearchInput
              only="mobile"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
            />
          }
        >
          <ContentActionButtons
            onUploadClick={openFilePicker}
            onCreateAppClick={() => setAppsPickerOpen(true)}
            hideAddButton={!loading && content.length === 0}
          />
        </ContentPageToolbar>
      </div>

      <div className="flex gap-4 flex-1 min-h-0">
        {/* content grid */}
        <div className="relative flex-1 min-h-0 flex">
          <ScrollBox
            ref={gridScrollRef}
            bleed
            className={`flex-1 pt-2 pb-[68px] md:pb-0 ${inspectedItem ? "xl:!overflow-hidden" : ""}`}
          >
            {loading ? (
              <SkeletonGrid />
            ) : content.length === 0 ? (
              <ContentEmptyState
                onUploadClick={openFilePicker}
                onAddAppClick={() => setAppsPickerOpen(true)}
              />
            ) : visibleContent.length === 0 ? (
              <p className="text-text-muted text-sm pt-8 text-center">
                No content matches your search or filter.
              </p>
            ) : (
              <div
                className={CONTENT_GRID}
              >
                {visibleContent.map((item) => (
                  <SelectableContentTile
                    key={item._id}
                    item={item}
                    checked={checkedIds.has(item._id)}
                    inspected={inspectedId === item._id}
                    dimmed={!!inspectedItem && inspectedId !== item._id}
                    selectionMode={checkedIds.size > 0}
                    onToggleSelect={toggleSelect}
                    onOpen={handleTileEdit}
                  />
                ))}
              </div>
            )}
          </ScrollBox>
          <ScrollToTopButton scrollRef={gridScrollRef} />
        </div>

        {/* inspector panel */}
        {inspectedItem && (
          <ContentDetailsPanel
            key={inspectedItem._id}
            item={inspectedItem}
            dockSide={panelDock.side}
            dockLeft={panelDock.left}
            onClose={() => setInspectedId(null)}
            onSave={handleSaveItem}
            onDelete={(item) => setSingleDeleteTarget(item)}
            onOpenAppSettings={
              inspectedItem.type === "app"
                ? () => {
                    setInspectedId(null);
                    openAppSettingsModal(inspectedItem);
                  }
                : undefined
            }
          />
        )}
      </div>

      <ConfirmDeleteModal
        open={deleteConfirmOpen}
        onOpenChange={setDeleteConfirmOpen}
        title="Delete Content"
        items={content
          .filter((item) => checkedIds.has(item._id))
          .map((item) => ({ id: item._id, name: item.name }))}
        onConfirm={handleBulkDeleteContent}
      />

      <ConfirmDeleteModal
        open={!!singleDeleteTarget}
        onOpenChange={(open) => !open && setSingleDeleteTarget(null)}
        title="Delete Content"
        items={
          singleDeleteTarget
            ? [{ id: singleDeleteTarget._id, name: singleDeleteTarget.name }]
            : []
        }
        onConfirm={handleConfirmSingleDelete}
      />

      <UploadProgressModal
        open={!!uploadState}
        fileName={uploadState?.fileName}
        isVideo={uploadState?.isVideo}
        progress={uploadState?.progress ?? 0}
        done={uploadState?.done ?? false}
        error={uploadState?.error}
        checking={uploadState?.checking ?? false}
        queueIndex={uploadState?.queueIndex}
        queueTotal={uploadState?.queueTotal}
        onCancel={handleCancelUpload}
        onClose={() => setUploadState(null)}
      />

      <AppsPickerModal
        open={appsPickerOpen}
        onOpenChange={setAppsPickerOpen}
        onSelectApp={(app) => {
          setAppsPickerOpen(false);
          // Reached via the picker — closing this modal should return to
          // it, not drop straight to the Content page.
          setReopenPickerOnClose(true);
          if (app.name === "Weather") {
            setWeatherEditTarget(null);
            setWeatherSettingsOpen(true);
          } else if (app.name === "Clock") {
            setClockEditTarget(null);
            setClockSettingsOpen(true);
          } else if (app.name === "RSS") {
            setRssEditTarget(null);
            setRssSettingsOpen(true);
          } else if (app.name === "Announcements") {
            setAnnouncementsEditTarget(null);
            setAnnouncementsSettingsOpen(true);
          } else {
            console.log("No settings screen built yet for:", app.name);
          }
        }}
      />

      <WeatherSettingsScreen
        // Remounts fresh every time this opens (key changes closed->open),
        // so all its internal state resets to defaults instead of carrying
        // over whatever was left from the last time it was open.
        key={weatherSettingsOpen ? weatherEditTarget?._id ?? "new" : "weather-closed"}
        open={weatherSettingsOpen}
        onOpenChange={appModalOpenChange(setWeatherSettingsOpen)}
        existingContent={weatherEditTarget}
        onSaved={fetchContent}
      />

      <ClockSettingsScreen
        key={clockSettingsOpen ? clockEditTarget?._id ?? "new" : "clock-closed"}
        open={clockSettingsOpen}
        onOpenChange={appModalOpenChange(setClockSettingsOpen)}
        existingContent={clockEditTarget}
        onSaved={fetchContent}
      />

      <RssSettingsScreen
        key={rssSettingsOpen ? rssEditTarget?._id ?? "new" : "rss-closed"}
        open={rssSettingsOpen}
        onOpenChange={appModalOpenChange(setRssSettingsOpen)}
        existingContent={rssEditTarget}
        onSaved={fetchContent}
        library={content}
      />

      <AnnouncementsSettingsScreen
        key={
          announcementsSettingsOpen
            ? announcementsEditTarget?._id ?? "new"
            : "announcements-closed"
        }
        open={announcementsSettingsOpen}
        onOpenChange={appModalOpenChange(setAnnouncementsSettingsOpen)}
        existingContent={announcementsEditTarget}
        onSaved={fetchContent}
        library={content}
      />
    </div>
  );
}

export default Content;
