import User from "../models/User.js";
import GoogleAuthChallenge from "../models/GoogleAuthChallenge.js";

export async function prepareAuthIndexes() {
  // A TTL on a User field deletes the entire account, not just the token.
  // Remove only that legacy TTL; leave every other existing index intact.
  let indexes;
  try {
    indexes = await User.collection.indexes();
  } catch (err) {
    if (err.code !== 26) throw err; // New database: no users collection yet.
    indexes = [];
  }
  for (const index of indexes) {
    if (
      Object.keys(index.key).length === 1 &&
      index.key.verificationTokenExpiry === 1 &&
      index.expireAfterSeconds !== undefined
    ) {
      try {
        await User.collection.dropIndex(index.name);
      } catch (err) {
        if (err.code !== 27) throw err; // Another instance already removed it.
      }
    }
  }
  // Enforce provider uniqueness before accepting Google authentication.
  await User.collection.createIndex({ googleId: 1 }, { unique: true, sparse: true });
  await GoogleAuthChallenge.createIndexes();
}
