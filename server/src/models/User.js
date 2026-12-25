import crypto from 'crypto';
import mongoose from 'mongoose';
import bcrypt from 'bcryptjs';

const { Schema } = mongoose;
const SALT_ROUNDS = 10;
const ACTIVE_LOGIN_STATUSES = ['Active', 'On shift', 'Off shift'];
const MAX_ACTIVE_SESSIONS = 10;

const activeSessionSchema = new Schema(
  {
    sessionIdHash: { type: String, required: true },
    expiresAt: { type: Date, required: true },
    createdAt: { type: Date, default: Date.now },
  },
  { _id: false }
);

const userSchema = new Schema(
  {
    name: {
      type: String,
      required: [true, 'User name is required'],
      trim: true,
      maxlength: 120,
    },
    email: {
      type: String,
      required: [true, 'Email is required'],
      lowercase: true,
      trim: true,
    },
    passwordHash: {
      type: String,
      required: [
        function () {
          return this.status !== 'Invite pending';
        },
        'Password hash is required',
      ],
      select: false,
    },
    role: {
      type: String,
      enum: ['super_admin', 'support_admin', 'owner', 'manager', 'kitchen', 'waiter'],
      required: [true, 'User role is required'],
    },
    cafeId: {
      type: Schema.Types.ObjectId,
      ref: 'Cafe',
      default: null,
    },
    status: {
      type: String,
      enum: ['Active', 'On shift', 'Off shift', 'Invite pending', 'Suspended'],
      default: 'Active',
    },
    shiftDetails: {
      floor: { type: String, trim: true, default: '' },
      shiftHours: { type: String, trim: true, default: '' },
    },
    lastLoginAt: {
      type: Date,
      default: null,
    },
    tokenVersion: {
      type: Number,
      default: 0,
    },
    activeSessions: {
      type: [activeSessionSchema],
      default: [],
      select: false,
    },
    inviteTokenHash: {
      type: String,
      default: null,
      select: false,
    },
    inviteExpiresAt: {
      type: Date,
      default: null,
      select: false,
    },
    inviteUsedAt: {
      type: Date,
      default: null,
    },
    // Forgot password: SHA-256 of the one-time link token (the raw token only goes in the email)
    resetTokenHash: {
      type: String,
      default: null,
      select: false,
    },
    resetExpiresAt: {
      type: Date,
      default: null,
      select: false,
    },
    resetRequestedAt: {
      type: Date,
      default: null,
      select: false,
    },
    passwordChangedAt: {
      type: Date,
      default: null,
    },
  },
  {
    timestamps: true,
    toJSON: {
      transform(_doc, ret) {
        delete ret.passwordHash;
        delete ret.activeSessions;
        delete ret.inviteTokenHash;
        delete ret.inviteExpiresAt;
        delete ret.resetTokenHash;
        delete ret.resetExpiresAt;
        delete ret.resetRequestedAt;
        delete ret.__v;
        return ret;
      },
    },
    toObject: {
      transform(_doc, ret) {
        delete ret.passwordHash;
        delete ret.activeSessions;
        delete ret.inviteTokenHash;
        delete ret.inviteExpiresAt;
        delete ret.resetTokenHash;
        delete ret.resetExpiresAt;
        delete ret.resetRequestedAt;
        delete ret.__v;
        return ret;
      },
    },
  }
);

// Supports platform users (cafeId: null) and multi-cafe staff memberships per email
userSchema.index({ email: 1, cafeId: 1 }, { unique: true });
userSchema.index({ email: 1 });
userSchema.index({ inviteTokenHash: 1 }, { sparse: true });
userSchema.index({ resetTokenHash: 1 }, { sparse: true });

userSchema.statics.hashToken = function hashToken(rawToken) {
  return crypto.createHash('sha256').update(String(rawToken)).digest('hex');
};

userSchema.statics.generateRandomToken = function generateRandomToken(byteLength = 32) {
  const rawToken = crypto.randomBytes(byteLength).toString('hex');
  const tokenHash = this.hashToken(rawToken);
  return { rawToken, tokenHash };
};

userSchema.statics.hashPassword = async function hashPassword(plainPassword) {
  if (!plainPassword || typeof plainPassword !== 'string' || plainPassword.length < 8) {
    throw new Error('Password must be at least 8 characters long.');
  }
  return bcrypt.hash(plainPassword, SALT_ROUNDS);
};

userSchema.methods.setPassword = async function setPassword(plainPassword) {
  this.passwordHash = await this.constructor.hashPassword(plainPassword);
};

userSchema.methods.comparePassword = async function comparePassword(candidatePassword) {
  if (!this.passwordHash || !candidatePassword) return false;
  return bcrypt.compare(candidatePassword, this.passwordHash);
};

userSchema.methods.isLoginAllowed = function isLoginAllowed() {
  return ACTIVE_LOGIN_STATUSES.includes(this.status);
};

userSchema.methods.registerSession = function registerSession(sessionId, expiresAt) {
  const now = Date.now();
  const sessionIdHash = this.constructor.hashToken(sessionId);
  const validExisting = (this.activeSessions || []).filter(
    (s) => s.expiresAt && s.expiresAt.getTime() > now
  );
  validExisting.push({ sessionIdHash, expiresAt, createdAt: new Date(now) });
  this.activeSessions = validExisting.slice(-MAX_ACTIVE_SESSIONS);
};

userSchema.methods.hasActiveSession = function hasActiveSession(sessionId) {
  if (!sessionId) return false;
  const now = Date.now();
  const targetHash = this.constructor.hashToken(sessionId);
  return (this.activeSessions || []).some(
    (s) => s.sessionIdHash === targetHash && s.expiresAt && s.expiresAt.getTime() > now
  );
};

userSchema.methods.revokeSession = function revokeSession(sessionId) {
  if (!sessionId) return false;
  const targetHash = this.constructor.hashToken(sessionId);
  const before = (this.activeSessions || []).length;
  this.activeSessions = (this.activeSessions || []).filter(
    (s) => s.sessionIdHash !== targetHash
  );
  return this.activeSessions.length < before;
};

userSchema.methods.revokeAllSessions = function revokeAllSessions() {
  this.activeSessions = [];
  this.tokenVersion = (this.tokenVersion || 0) + 1;
};

export const User = mongoose.model('User', userSchema);
