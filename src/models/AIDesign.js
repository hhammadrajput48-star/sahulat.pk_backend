import mongoose from 'mongoose';
import { AI_JOB_STATUS, EVENT_TYPE, values } from '../config/enums.js';
import {
  defineModel,
  fileRefSchema,
  jsonOptions,
  maxItems,
  paisa,
  ref,
  schemaOptions,
} from './plugins/fields.js';
import { preventHardDelete } from './plugins/guards.js';

const suggestionSchema = new mongoose.Schema(
  {
    title: { type: String, required: true, trim: true, maxlength: 150 },
    description: { type: String, required: true, trim: true, maxlength: 3000 },
    items: { type: [{ type: String, trim: true, maxlength: 150 }], validate: maxItems(40) },
    // AI budgets are estimates only, never guaranteed prices. The flag is fixed so clients must show it.
    estimatedBudgetPaisa: paisa(),
    isEstimate: { type: Boolean, default: true, immutable: true },
    generatedImages: { type: [fileRefSchema], validate: maxItems(4) },
  },
  { toJSON: jsonOptions() },
);

const aiDesignSchema = new mongoose.Schema(
  {
    customer: ref('User', { required: true, immutable: true }),
    image: { type: fileRefSchema, required: true }, // uploaded room/venue photo (private)
    eventType: { type: String, enum: values(EVENT_TYPE), required: true },
    budgetPaisa: paisa(),
    preferences: {
      style: { type: String, trim: true, maxlength: 100 },
      colors: { type: [{ type: String, trim: true, maxlength: 30 }], validate: maxItems(8) },
      notes: { type: String, trim: true, maxlength: 1000 },
    },
    // What the AI saw in the photo (checked BEFORE suggestions are made).
    photoAnalysis: {
      suitable: Boolean,
      description: { type: String, trim: true, maxlength: 500 },
      detected: { type: [{ type: String, trim: true, maxlength: 60 }], validate: maxItems(20) },
    },
    status: { type: String, enum: values(AI_JOB_STATUS), default: AI_JOB_STATUS.PENDING },
    provider: { type: String, trim: true, maxlength: 40 },
    model: { type: String, trim: true, maxlength: 80 },
    suggestions: { type: [suggestionSchema], validate: maxItems(3) },
    selectedSuggestion: mongoose.Schema.Types.ObjectId, // _id of one embedded suggestion
    selectedAt: Date,
    booking: ref('Booking'), // booking created to request a worker quote for the chosen design
    usage: {
      inputTokens: { type: Number, min: 0, validate: Number.isInteger },
      outputTokens: { type: Number, min: 0, validate: Number.isInteger },
    },
    errorMessage: { type: String, maxlength: 500 },
  },
  schemaOptions(),
);

aiDesignSchema.pre('validate', function () {
  if (this.selectedSuggestion && !this.suggestions.id(this.selectedSuggestion)) {
    this.invalidate('selectedSuggestion', 'Selected suggestion does not exist on this design');
  }
});

aiDesignSchema.index({ customer: 1, createdAt: -1 });
aiDesignSchema.index({ status: 1, createdAt: -1 });
aiDesignSchema.plugin(preventHardDelete);

export const AIDesign = defineModel('AIDesign', aiDesignSchema);
