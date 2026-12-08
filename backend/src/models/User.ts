import { model, Schema } from 'mongoose';
import type { InferSchemaType } from 'mongoose';

export const USER_STATUSES = ['active', 'pending', 'suspended'] as const;
export const PLATFORM_ROLES = ['user', 'platform_admin'] as const;

// Accept encoded hashes only. Hash generation and verification belong to Step 4.
const encodedPasswordHash = /^(?:\$2[aby]\$(?:1\d|2\d|3[01])\$[./A-Za-z0-9]{53}|\$argon2id\$v=19\$m=[1-9]\d*,t=[1-9]\d*,p=[1-9]\d*\$[A-Za-z0-9+/]{22,}={0,2}\$[A-Za-z0-9+/]{43,}={0,2})$/;

export const userSchema = new Schema({
  fullName: { type: String, required: true, trim: true, maxlength: 120 },
  email: {
    type: String,
    required: true,
    trim: true,
    lowercase: true,
    maxlength: 254,
    match: [/^[^\s@]+@[^\s@]+\.[^\s@]+$/, 'Email must be a valid email address.'],
  },
  passwordHash: {
    type: String,
    required: true,
    select: false,
    maxlength: 1024,
    validate: {
      validator: (value: string) => encodedPasswordHash.test(value),
      message: 'Password hash must be an encoded bcrypt or Argon2id hash.',
    },
  },
  status: { type: String, enum: USER_STATUSES, required: true, default: 'pending' },
  emailVerified: { type: Boolean, required: true, default: false },
  // Platform authority is independent of all organisation memberships.
  platformRole: { type: String, enum: PLATFORM_ROLES, required: true, default: 'user' },
}, {
  timestamps: true,
  toJSON: {
    transform(_document, result) {
      Reflect.deleteProperty(result, 'passwordHash');
      return result;
    },
  },
  toObject: {
    transform(_document, result) {
      Reflect.deleteProperty(result, 'passwordHash');
      return result;
    },
  },
});

userSchema.index({ email: 1 }, { unique: true });

export type UserRecord = InferSchemaType<typeof userSchema>;
export const User = model('User', userSchema);
