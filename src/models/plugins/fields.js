import mongoose from 'mongoose';

const { Schema } = mongoose;

export const defineModel = (name, schema) => mongoose.models[name] ?? mongoose.model(name, schema);

export const ref = (model, options = {}) => ({
  type: Schema.Types.ObjectId,
  ref: model,
  ...options,
});

// All money is an integer number of paisa (Rs. 5,000 = 500000). Floats are rejected.
export const paisa = (options = {}) => ({
  type: Number,
  min: 0,
  validate: {
    validator: (v) => Number.isSafeInteger(v),
    message: '{PATH} must be a whole number of paisa',
  },
  ...options,
});

export const maxItems = (limit) => ({
  validator: (arr) => !arr || arr.length <= limit,
  message: `{PATH} cannot contain more than ${limit} items`,
});

const deletePath = (obj, path) => {
  const keys = path.split('.');
  let cur = obj;
  for (let i = 0; i < keys.length - 1; i += 1) {
    cur = cur?.[keys[i]];
    if (!cur || typeof cur !== 'object') return;
  }
  delete cur[keys.at(-1)];
};

export const jsonOptions = (hide = []) => ({
  transform(_doc, ret) {
    if (ret._id !== undefined) {
      ret.id = ret._id;
      delete ret._id;
    }
    delete ret.__v;
    for (const path of hide) deletePath(ret, path);
    return ret;
  },
});

export const schemaOptions = ({ hide = [], ...rest } = {}) => ({
  timestamps: true,
  toJSON: jsonOptions(hide),
  ...rest,
});

export const pointSchema = new Schema(
  {
    type: { type: String, enum: ['Point'], default: 'Point', required: true },
    // GeoJSON order is [longitude, latitude]
    coordinates: {
      type: [Number],
      required: true,
      validate: {
        validator: (c) =>
          Array.isArray(c) &&
          c.length === 2 &&
          c[0] >= -180 &&
          c[0] <= 180 &&
          c[1] >= -90 &&
          c[1] <= 90,
        message: 'coordinates must be [longitude, latitude] within valid ranges',
      },
    },
  },
  { _id: false },
);

// Reference to a stored file. Only a storage key is kept; private files are served through
// short-lived signed URLs, so the key is never returned in API responses.
export const fileRefSchema = new Schema(
  {
    provider: { type: String, enum: ['cloudinary', 's3', 'local'], default: 'local' },
    publicId: { type: String, required: true, maxlength: 300 },
    resourceType: { type: String, enum: ['image', 'raw', 'video'], default: 'image' },
    mimeType: { type: String, required: true, maxlength: 100 },
    bytes: { type: Number, required: true, min: 0, max: 26_214_400, validate: Number.isInteger },
    originalName: { type: String, trim: true, maxlength: 255 },
    access: { type: String, enum: ['private', 'public'], default: 'private' },
    uploadedAt: { type: Date, default: Date.now },
  },
  {
    toJSON: {
      transform(_doc, ret) {
        ret.id = ret._id;
        delete ret._id;
        delete ret.publicId;
        delete ret.provider;
        return ret;
      },
    },
  },
);

export const addressSnapshotSchema = new Schema(
  {
    line1: { type: String, required: true, trim: true, maxlength: 200 },
    line2: { type: String, trim: true, maxlength: 200 },
    area: { type: String, required: true, trim: true, maxlength: 100 },
    city: { type: String, required: true, trim: true, maxlength: 100, default: 'Karachi' },
    postalCode: { type: String, trim: true, maxlength: 12 },
    location: pointSchema,
  },
  { _id: false },
);
