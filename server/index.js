import express from "express";
import cookieParser from "cookie-parser";

/**
 * replaced these...
 * import dotenv from "dotenv";
 * dotenv.config();
 *
 * loads and runs dotenv/config - dotenv automatically calls config()
 * variables from .env still available through process.env
 */
import "dotenv/config";
import cors from "cors";
import helmet from "helmet";

// database configuration
import connectDB from "./config/db.js";
import { prepareAuthIndexes } from "./config/authIndexes.js";

// wire MQTT, check-device-active, update-device-offline into index
import "./services/mqttService.js";
import "./services/heartbeatListener.js";
import startOfflineChecker from "./services/offlineChecker.js";

// wiring routes
import authRoutes from "./routes/authRoutes.js";
import adminRoutes from "./routes/adminRoutes.js";
import feedbackRoutes from "./routes/feedbackRoutes.js";
import contentRoutes from "./routes/contentRoutes.js";
import assignmentRoutes from "./routes/assignmentRoutes.js";
import deviceRoutes from "./routes/deviceRoutes.js";
import manifestRoutes from "./routes/manifestRoutes.js";
import playlistRoutes from "./routes/playlistRoutes.js";
import pairingRoutes from "./routes/pairingRoutes.js";
import appBundleRoutes from "./routes/appBundleRoutes.js";
import feedRoutes from "./routes/feedRoutes.js";

// file upload
import uploadRoutes from "./routes/uploadRoutes.js";

const app = express(); // creates express application
// How many proxies sit in front of the API: 1 when it is called directly, 5 when the
// frontend forwards /api to it (Render rewrite: the client, Cloudflare twice, then
// two Render addresses), so the rate limits see the real client address. Set
// TRUST_PROXY_HOPS on the Render service.
app.set("trust proxy", Number(process.env.TRUST_PROXY_HOPS) || 1);

// gets the PORT from .env or fallback keeps server runnable without a .env file
const PORT = process.env.PORT || 3000;

// adds middleware that runs on every incoming request
app.use(express.json());

// middleware: runs on every incoming req - adds special HTTP res headers (Access-Control-Allow-Origin)
// app.use(cors());
app.use(cors({ origin: process.env.CLIENT_URL, credentials: true }));
app.use(cookieParser());
app.use(helmet());

// mounts your router at the /<route> path prefix.
app.use("/auth", authRoutes);
app.use("/admin", adminRoutes);
app.use("/feedback", feedbackRoutes);
app.use("/content", contentRoutes);
app.use("/devices", deviceRoutes);
app.use("/assignments", assignmentRoutes);
app.use("/manifest", manifestRoutes);
app.use("/playlists", playlistRoutes);
app.use("/upload", uploadRoutes);
app.use("/pairing", pairingRoutes);
app.use("/apps", cors(), appBundleRoutes);
app.use("/apps", cors(), feedRoutes);

// create /health - when somebody sends a GET req to /health - they receive { status: "ok" }
// req from client and res sent from server
app.get("/health", (req, res) => {
  res.json({ status: "ok" }); // sends JSON data
});

// server starts with NODEMON (npm i -d nodemon) - automatically starts server - when there is a change
// use this script in package.json - "dev": "nodemon index.js" - npm run dev
connectDB().then(async () => {
  await prepareAuthIndexes();
  // server only starts accepting requests once DB is connected, so no request hits a dead DB
  const PORT = process.env.PORT || 5000;
  app.listen(PORT, () => {
    console.log(`Server running on port ${PORT}`);
  });

  startOfflineChecker();
}).catch((error) => {
  console.error("Failed to prepare authentication indexes:", error.message);
  process.exit(1);
});
