const SCRIPT_URL = "https://accounts.google.com/gsi/client";
let pending;

// Share one official SDK script across auth pages and React Strict Mode mounts.
export function loadGoogleIdentity() {
  if (window.google?.accounts?.id) return Promise.resolve(window.google.accounts.id);
  if (pending) return pending;

  pending = new Promise((resolve, reject) => {
    const script = document.createElement("script");
    script.src = SCRIPT_URL;
    script.async = true;
    script.defer = true;
    const timer = setTimeout(failed, 20000);

    function failed() {
      clearTimeout(timer);
      script.remove();
      pending = undefined;
      reject(new Error("Couldn't load Google sign-in. Check your connection or browser shields, then retry."));
    }

    script.onerror = failed;
    script.onload = () => {
      clearTimeout(timer);
      if (window.google?.accounts?.id) resolve(window.google.accounts.id);
      else failed();
    };
    document.head.appendChild(script);
  });
  return pending;
}
