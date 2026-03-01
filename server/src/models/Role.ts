import mongoose, { Document, Schema } from 'mongoose';

export interface IRole extends Document {
  name: string;
  color: string;
  permissions: number;
  position: number;
  serverId: mongoose.Types.ObjectId;
  isDefault: boolean;
  createdAt: Date;
  updatedAt: Date;
}

const roleSchema = new Schema<IRole>(
  {
    name: {
      type: String,
      required: true,
      trim: true,
      maxlength: 100,
    },
    color: {
      type: String,
      default: '#99AAB5',
    },
    permissions: {
      type: Number,
      default: 0,
    },
    position: {
      type: Number,
      default: 0,
    },
    serverId: {
      type: Schema.Types.ObjectId,
      ref: 'Server',
      required: true,
    },
    isDefault: {
      type: Boolean,
      default: false,
    },
  },
  { timestamps: true }
);

roleSchema.index({ serverId: 1, position: 1 });

export const Role = mongoose.model<IRole>('Role', roleSchema);
