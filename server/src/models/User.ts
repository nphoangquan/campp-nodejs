import mongoose, { Document, Schema } from 'mongoose';
import bcrypt from 'bcryptjs';

export type UserStatus = 'online' | 'idle' | 'dnd' | 'offline' | 'invisible';

export interface IUser extends Document {
  username: string;
  email: string;
  passwordHash: string;
  displayName: string;
  avatar: string;
  banner: string;
  status: UserStatus;
  invisibleMode: boolean;
  activityStatus: string;
  friends: mongoose.Types.ObjectId[];
  friendRequests: {
    incoming: mongoose.Types.ObjectId[];
    outgoing: mongoose.Types.ObjectId[];
  };
  servers: mongoose.Types.ObjectId[];
  mutedServers: mongoose.Types.ObjectId[];
  createdAt: Date;
  updatedAt: Date;
  comparePassword(password: string): Promise<boolean>;
}

const userSchema = new Schema<IUser>(
  {
    username: {
      type: String,
      required: true,
      unique: true,
      trim: true,
      minlength: 2,
      maxlength: 32,
    },
    email: {
      type: String,
      required: true,
      unique: true,
      lowercase: true,
      trim: true,
    },
    passwordHash: {
      type: String,
      required: true,
    },
    displayName: {
      type: String,
      required: true,
      trim: true,
      maxlength: 32,
    },
    avatar: {
      type: String,
      default: '',
    },
    banner: {
      type: String,
      default: '',
    },
    status: {
      type: String,
      enum: ['online', 'idle', 'dnd', 'offline', 'invisible'],
      default: 'offline',
    },
    invisibleMode: {
      type: Boolean,
      default: false,
    },
    activityStatus: {
      type: String,
      default: '',
      maxlength: 128,
    },
    friends: [{ type: Schema.Types.ObjectId, ref: 'User' }],
    friendRequests: {
      incoming: [{ type: Schema.Types.ObjectId, ref: 'User' }],
      outgoing: [{ type: Schema.Types.ObjectId, ref: 'User' }],
    },
    servers: [{ type: Schema.Types.ObjectId, ref: 'Server' }],
    mutedServers: { type: [Schema.Types.ObjectId], ref: 'Server', default: [] },
  },
  {
    timestamps: true,
  }
);

userSchema.methods.comparePassword = async function (password: string): Promise<boolean> {
  return bcrypt.compare(password, this.passwordHash);
};

// Loai bo passwordHash khi serialize sang JSON
userSchema.set('toJSON', {
  transform: (_doc, ret) => {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    delete (ret as any).passwordHash;
    return ret;
  },
});

export const User = mongoose.model<IUser>('User', userSchema);
