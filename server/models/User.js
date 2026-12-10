import mongoose from "mongoose";
import bcrypt from "bcrypt";
import { LIMITS, maxLengthWhenChanged } from "../utils/fieldLimits.js";

const UserSchema = new mongoose.Schema(
  {
    firstName: {
      type: String,
      required: true,
      trim: true,
      validate: maxLengthWhenChanged("firstName", LIMITS.firstName, "First name"),
    },
    lastName: {
      type: String,
      required: false,
      trim: true,
      validate: maxLengthWhenChanged("lastName", LIMITS.lastName, "Last name"),
    },
    // How many feedback messages this account has sent in total (the limit is in
    // feedbackController.js). Kept here, not counted from the messages, so
    // deleting a message doesn't give the slot back.
    feedbackCount: {
      type: Number,
      default: 0,
      select: false,
    },
    // Short unique handle shown in the admin list, made once at sign-up.
    // Sparse: accounts created before usernames existed simply have none.
    username: {
      type: String,
      unique: true,
      sparse: true,
      lowercase: true,
    },
    email: {
      type: String,
      required: true,
      unique: true,
      trim: true,
      lowercase: true,
    },
    googleId: {
      type: String,
      unique: true,
      sparse: true,
      select: false,
      minlength: 1,
    },
    termsAcceptedAt: { type: Date },
    password: {
      type: String,
      required: function () {
        return !this.googleId;
      },
      select: false,
    },
    role: {
      type: String,
      enum: ["admin", "user"],
      default: "user",
    },
    emailVerified: {
      type: Boolean,
      default: false,
    },
    verificationToken: {
      type: String,
      select: false,
    },
    verificationTokenExpiry: {
      type: Date,
      select: false,
    },
    resetPasswordToken: {
      type: String,
      select: false,
    },
    resetPasswordExpiry: {
      type: Date,
      select: false,
    },
    failedLoginAttempts: {
      type: Number,
      default: 0,
      select: false,
    },
  },
  { timestamps: true },
);

UserSchema.pre("save", async function () {
  if (!this.isModified("password") || !this.password) {
    return;
  }
  this.password = await bcrypt.hash(this.password, 10);
});

UserSchema.methods.comparePassword = async function (candidatePassword) {
  if (
    typeof candidatePassword !== "string" ||
    typeof this.password !== "string"
  ) {
    return false;
  }
  return bcrypt.compare(candidatePassword, this.password);
};

const User = mongoose.model("User", UserSchema);

export default User;
