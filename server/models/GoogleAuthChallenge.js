import mongoose from "mongoose";

// Expiry is checked in every query; TTL only removes abandoned challenges.
const schema = new mongoose.Schema({
  _id: { type: String, required: true },
  expiresAt: { type: Date, required: true, expires: 0 },
});

export default mongoose.model("GoogleAuthChallenge", schema);
