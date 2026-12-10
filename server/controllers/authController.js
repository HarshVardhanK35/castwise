import jwt from "jsonwebtoken";
import crypto from "crypto";

import User from "../models/User.js";
import Device from "../models/Device.js";
import Assignment from "../models/Assignment.js";
import Feedback from "../models/Feedback.js";
import Content from "../models/Content.js";
import Playlist from "../models/Playlist.js";
import { deleteFileOfContent } from "../utils/cloudinaryFiles.js";

import { sendEmail } from "../utils/sendEmail.js";
import { generateUsername } from "../utils/username.js";
import { validationMessage } from "../utils/fieldLimits.js";
import { emailLookup } from "../utils/emailLookup.js";
import { sendAuthSession } from "../utils/sendAuthSession.js";
import {
  buildVerificationEmail,
  buildResetPasswordEmail,
  buildAccountLockedEmail,
} from "../utils/emailTemplates.js";

function hashToken(rawToken) {
  return crypto.createHash("sha256").update(rawToken).digest("hex");
}

function isPasswordStrong(password) {
  return (
    typeof password === "string" &&
    password.length >= 8 &&
    /\d/.test(password) &&
    /[A-Z]/.test(password)
  );
}

// send verification email
export async function sendVerificationEmail(user) {
  const rawToken = crypto.randomBytes(32).toString("hex");
  user.verificationToken = hashToken(rawToken);
  user.verificationTokenExpiry = Date.now() + 24 * 60 * 60 * 1000;
  await user.save();

  const link = `${process.env.CLIENT_URL}/verify-email?token=${rawToken}`;

  const { subject, html, text } = buildVerificationEmail(link);
  await sendEmail({ to: user.email, subject, html, text });
}

export const register = async (req, res) => {
  try {
    const { firstName, lastName, email, password } = req.body;

    if (typeof email !== "string" || !email.trim()) {
      return res.status(400).json({ message: "A valid email is required" });
    }

    if (!isPasswordStrong(password)) {
      return res.status(400).json({
        message:
          "Password must be at least 8 characters with one number and one uppercase letter",
      });
    }

    if (await User.exists(emailLookup(email))) {
      return res.status(409).json({ message: "An account with this email already exists" });
    }

    const user = await User.create({
      firstName,
      lastName,
      username: await generateUsername(firstName, lastName),
      email: email.trim().toLowerCase(),
      password,
    });

    try {
      await sendVerificationEmail(user);
    } catch (emailErr) {
      console.error("Failed to send verification email:", emailErr.message);
      return res.status(500).json({
        message:
          'Account created, but we couldn\'t send the verification email. Use "Resend verification" from the login page to try again.',
      });
    }

    user.password = undefined;
    res.status(201).json(user);
  } catch (err) {
    if (err.code === 11000) {
      // Two sign-ups drew the same username at the same instant: try again.
      if (err.keyPattern?.username) {
        return res
          .status(409)
          .json({ message: "Something went wrong, please try again" });
      }
      return res
        .status(409)
        .json({ message: "An account with this email already exists" });
    }
    res.status(400).json({ message: validationMessage(err) });
  }
};

export const verifyEmail = async (req, res) => {
  try {
    const { token } = req.query;
    if (!token) {
      return res.status(400).json({ message: "Token is required" });
    }
    const hashedToken = hashToken(token);

    const user = await User.findOne({
      verificationToken: hashedToken,
      verificationTokenExpiry: { $gt: Date.now() },
    }).select("+verificationToken +verificationTokenExpiry");

    if (!user) {
      return res
        .status(400)
        .json({ message: "Invalid or expired verification link" });
    }

    user.emailVerified = true;
    user.verificationToken = undefined;
    user.verificationTokenExpiry = undefined;
    await user.save();

    res.status(200).json({ message: "Email verified successfully" });
  } catch (err) {
    res.status(500).json({ message: err.message });
  }
};

export const resendVerification = async (req, res) => {
  try {
    const { email } = req.body;

    if (typeof email !== "string") {
      return res
        .status(404)
        .json({ message: "No account found with that email" });
    }

    const user = await User.findOne(emailLookup(email)).select("+googleId");

    if (!user) {
      return res
        .status(404)
        .json({ message: "No account found with that email" });
    }

    if (user.emailVerified) {
      return res.status(400).json({ message: "Email is already verified" });
    }

    try {
      await sendVerificationEmail(user);
    } catch (emailErr) {
      console.error("Failed to resend verification email:", emailErr.message);
      return res.status(500).json({
        message: "Failed to send verification email. Please try again.",
      });
    }

    res.status(200).json({ message: "Verification email resent" });
  } catch (err) {
    res.status(500).json({ message: err.message });
  }
};

export const forgotPassword = async (req, res) => {
  try {
    const { email } = req.body;

    if (typeof email !== "string") {
      return res
        .status(404)
        .json({ message: "No account found with that email" });
    }

    const user = await User.findOne(emailLookup(email)).select("+password +googleId");

    if (!user) {
      return res
        .status(404)
        .json({ message: "No account found with that email" });
    }

    if (!user.password) {
      return res.status(400).json({ message: "Please continue with Google to access this account." });
    }

    const rawToken = crypto.randomBytes(32).toString("hex");
    user.resetPasswordToken = hashToken(rawToken);
    user.resetPasswordExpiry = Date.now() + 60 * 60 * 1000;
    await user.save();

    const link = `${process.env.CLIENT_URL}/reset-password?token=${rawToken}`;

    try {
      const { subject, html, text } = buildResetPasswordEmail(link);
      await sendEmail({ to: user.email, subject, html, text });
    } catch (emailErr) {
      console.error("Failed to send reset email:", emailErr.message);
      return res
        .status(500)
        .json({ message: "Failed to send reset email. Please try again." });
    }

    res.status(200).json({ message: "Password reset link sent" });
  } catch (err) {
    res.status(500).json({ message: err.message });
  }
};

export const resetPassword = async (req, res) => {
  try {
    const { token, newPassword } = req.body;

    if (!token || !newPassword) {
      return res
        .status(400)
        .json({ message: "Token and new password are required" });
    }

    if (!isPasswordStrong(newPassword)) {
      return res.status(400).json({
        message:
          "Password must be at least 8 characters with one number and one uppercase letter",
      });
    }

    const hashedToken = hashToken(token);

    const user = await User.findOne({
      resetPasswordToken: hashedToken,
      resetPasswordExpiry: { $gt: Date.now() },
    }).select("+resetPasswordToken +resetPasswordExpiry +failedLoginAttempts +googleId");

    if (!user) {
      return res.status(400).json({ message: "Invalid or expired reset link" });
    }

    user.password = newPassword;
    user.resetPasswordToken = undefined;
    user.resetPasswordExpiry = undefined;
    user.failedLoginAttempts = 0;
    await user.save();

    res.status(200).json({ message: "Password reset successfully" });
  } catch (err) {
    res.status(500).json({ message: err.message });
  }
};

export const getAllUsers = async (req, res) => {
  try {
    const users = await User.find();
    res.status(200).json(users);
  } catch (err) {
    res.status(500).json({ message: err.message });
  }
};

export const getMe = async (req, res) => {
  try {
    const user = await User.findById(req.user.id);
    if (!user) {
      return res.status(404).json({ message: "User not found" });
    }
    res.status(200).json({
      id: user._id,
      firstName: user.firstName,
      lastName: user.lastName,
      email: user.email,
      role: user.role,
      emailVerified: user.emailVerified,
    });
  } catch (err) {
    res.status(500).json({ message: err.message });
  }
};

// Shared by password login and explicit Google linking, including lockout.
export async function checkPasswordForLogin(user, password, res) {
  const lockedMessage = "Too many attempts. Check your email to reset your password and regain access.";
  if (!user.password) {
    res.status(401).json({ message: "Please continue with Google to access this account." });
    return false;
  }
  if (user.failedLoginAttempts >= 5) {
    res.status(423).json({ message: lockedMessage });
    return false;
  }
  if (await user.comparePassword(password)) return true;

  const updated = await User.findOneAndUpdate(
    { _id: user._id, password: user.password },
    { $inc: { failedLoginAttempts: 1 } },
    { new: true },
  ).select("+failedLoginAttempts");
  if (!updated) {
    res.status(401).json({ message: "Invalid credentials" });
    return false;
  }
  if (updated.failedLoginAttempts === 5) {
    const rawToken = crypto.randomBytes(32).toString("hex");
    await User.updateOne({ _id: user._id }, { $set: {
      resetPasswordToken: hashToken(rawToken),
      resetPasswordExpiry: new Date(Date.now() + 60 * 60 * 1000),
    } });
    const link = `${process.env.CLIENT_URL}/reset-password?token=${rawToken}`;
    try {
      const { subject, html, text } = buildAccountLockedEmail(link);
      await sendEmail({ to: user.email, subject, html, text });
    } catch (emailErr) {
      console.error("Failed to send lockout email:", emailErr.message);
    }
  }
  res.status(updated.failedLoginAttempts >= 5 ? 423 : 401).json({
    message: updated.failedLoginAttempts >= 5 ? lockedMessage : "Invalid credentials",
  });
  return false;
}

export const login = async (req, res) => {
  try {
    const { email, password } = req.body;
    if (typeof email !== "string" || typeof password !== "string") {
      return res.status(400).json({ message: "Invalid credentials" });
    }
    const user = await User.findOne(emailLookup(email)).select("+password +failedLoginAttempts +googleId");
    if (!user) {
      return res.status(401).json({ message: "Invalid credentials" });
    }
    if (!(await checkPasswordForLogin(user, password, res))) return;
    await User.updateOne({ _id: user._id }, { $set: { failedLoginAttempts: 0 } });
    if (!user.emailVerified) {
      return res.status(403).json({ message: "Please verify your email before logging in" });
    }
    return sendAuthSession(res, user);
  } catch (err) {
    res.status(500).json({ message: err.message });
  }
};

export const refresh = async (req, res) => {
  try {
    const refreshToken = req.cookies.refreshToken;
    if (!refreshToken) {
      return res.status(401).json({ message: "No refresh token" });
    }

    const decoded = jwt.verify(refreshToken, process.env.REFRESH_TOKEN_SECRET);
    const user = await User.findById(decoded.id);
    if (!user) {
      return res.status(401).json({ message: "Invalid refresh token" });
    }

    const accessToken = jwt.sign(
      { id: user._id, role: user.role },
      process.env.JWT_SECRET,
      { expiresIn: "30m" },
    );

    res.status(200).json({ token: accessToken });
  } catch (err) {
    res.status(401).json({ message: "Invalid or expired refresh token" });
  }
};

export const logout = (req, res) => {
  res.clearCookie("refreshToken");
  res.status(200).json({ message: "Logged out" });
};

export const deleteUser = async (req, res) => {
  try {
    // An admin can't delete their own account from the admin panel.
    if (req.params.id === req.user.id) {
      return res
        .status(400)
        .json({ message: "You can't delete your own account" });
    }

    const user = await User.findById(req.params.id);
    if (!user) {
      return res.status(404).json({ message: "User not found" });
    }

    const devices = await Device.find({ userId: user._id });
    const deviceIds = devices.map((d) => d._id);

    // "$in" is a mongoDB operator that matches any value in a given array
    await Assignment.deleteMany({ deviceId: { $in: deviceIds } });
    await Device.deleteMany({ userId: user._id });
    await Feedback.deleteMany({ userId: user._id });

    // their library and playlists go too, and the uploaded files with them (they would otherwise stay
    // in Cloudinary, reachable by their links, with nobody to own them)
    const contents = await Content.find({ userId: user._id });
    await Playlist.deleteMany({ userId: user._id });
    await Content.deleteMany({ userId: user._id });
    for (const content of contents) {
      await deleteFileOfContent(content);
    }

    await user.deleteOne();

    res.status(200).json({
      message:
        "User, their screens, assignments, feedback, content and playlists deleted",
    });
  } catch (err) {
    res.status(500).json({ message: err.message });
  }
};
