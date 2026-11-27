import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument, Schema as MongooseSchema, Types } from 'mongoose';
import { mongooseTransform } from '../../utils/mongoose-transform';
import { SOCIAL_FLOW_MODES } from '../../utils/platform.constants';

/**
 * A brand / salon whose channels we manage.
 * Zernio mode: maps 1:1 to a Zernio profile (externalId = this document's id).
 * TapGro-own mode: local-only; providerProfileId is `tapgro_<id>`.
 */
@Schema({ timestamps: true })
export class SocialProfile {
  @Prop({ required: true, trim: true, unique: true })
  name: string;

  @Prop({ type: String, default: '' })
  description: string;

  /** Accent color on Zernio (hex, e.g. #F8A5A5). */
  @Prop({ type: String, default: '' })
  color: string;

  /** IANA timezone for scheduling (e.g. Asia/Kolkata). Empty = UTC default. */
  @Prop({ type: String, default: '' })
  timezone: string;

  /** Optional id in another TapGro system (e.g. salon id). */
  @Prop({ type: String, default: '', index: true })
  externalRef: string;

  /** Set when the profile belongs to a customer-app user (one profile per customer). */
  @Prop({
    type: MongooseSchema.Types.ObjectId,
    ref: 'Customer',
    default: undefined,
  })
  customer?: Types.ObjectId;

  /** zernio | tapgro — how this profile’s channels were created. */
  @Prop({ type: String, default: 'zernio' })
  provider: string;

  @Prop({ type: String, required: true, unique: true, index: true })
  providerProfileId: string;

  @Prop({ type: Boolean, default: true })
  isActive: boolean;

  @Prop({ type: Date, default: null })
  lastSyncedAt: Date | null;
}

export const CHANNEL_STATUSES = [
  'connected',
  'warning',
  'needs_reconnect',
  'disconnected',
] as const;

@Schema({ _id: false })
export class ChannelTestResult {
  @Prop({ type: String, enum: ['health', 'post'] })
  mode: string;

  @Prop({ type: Boolean })
  success: boolean;

  @Prop({ type: String, default: '' })
  message: string;

  @Prop({ type: String, default: '' })
  postId: string;

  @Prop({ type: String, default: '' })
  postUrl: string;

  @Prop({ type: Date })
  at: Date;
}
export const ChannelTestResultSchema =
  SchemaFactory.createForClass(ChannelTestResult);

/** One connected account: a Facebook Page, Instagram, GBP location, YouTube channel, Meta ad account… */
@Schema({ timestamps: true })
export class SocialChannel {
  @Prop({
    type: MongooseSchema.Types.ObjectId,
    ref: 'SocialProfile',
    required: true,
    index: true,
  })
  profile: Types.ObjectId;

  /** Our platform slug (facebook, instagram, google_business, meta_ads…). */
  @Prop({ required: true, index: true })
  platform: string;

  /** Provider's platform value (e.g. googlebusiness, metaads). */
  @Prop({ type: String, default: '' })
  providerPlatform: string;

  @Prop({ type: String, required: true, unique: true, index: true })
  providerAccountId: string;

  @Prop({ type: String, default: '' })
  username: string;

  @Prop({ type: String, default: '' })
  displayName: string;

  @Prop({ type: String, default: '' })
  avatarUrl: string;

  @Prop({
    type: String,
    enum: [...CHANNEL_STATUSES],
    default: 'connected',
    index: true,
  })
  status: string;

  @Prop({ type: Boolean, default: true })
  canPost: boolean;

  @Prop({ type: Boolean, default: true })
  canFetchAnalytics: boolean;

  @Prop({ type: [String], default: [] })
  issues: string[];

  @Prop({ type: Date, default: null })
  lastHealthAt: Date | null;

  @Prop({ type: ChannelTestResultSchema, default: null })
  lastTest: ChannelTestResult | null;

  @Prop({ type: Date, default: null })
  connectedAt: Date | null;

  @Prop({ type: Date, default: null })
  disconnectedAt: Date | null;

  @Prop({ type: String, default: '' })
  disconnectReason: string;

  /** Which stack owns this channel’s tokens / API calls. */
  @Prop({
    type: String,
    enum: [...SOCIAL_FLOW_MODES],
    default: 'zernio',
    index: true,
  })
  flowMode: string;

  /** AES-encrypted user/page access token (TapGro-own only). Never expose via API. */
  @Prop({ type: String, default: '', select: false })
  accessTokenEnc: string;

  @Prop({ type: String, default: '', select: false })
  refreshTokenEnc: string;

  @Prop({ type: Date, default: null })
  tokenExpiresAt: Date | null;

  @Prop({ type: [String], default: [] })
  scopes: string[];

  /** Facebook Page id (Meta). */
  @Prop({ type: String, default: '' })
  externalPageId: string;

  /** Instagram professional user id. */
  @Prop({ type: String, default: '' })
  externalIgUserId: string;

  /** Google Business location resource name, e.g. locations/123. */
  @Prop({ type: String, default: '' })
  externalLocationName: string;

  /** Google Business account resource name, e.g. accounts/456. */
  @Prop({ type: String, default: '' })
  externalAccountId: string;
}

export const CONNECT_SESSION_STATUSES = [
  'pending',
  'connected',
  'failed',
] as const;

/** One "Connect channel" attempt; `state` is round-tripped through OAuth. */
@Schema({ timestamps: true })
export class SocialConnectSession {
  @Prop({ required: true, unique: true, index: true })
  state: string;

  @Prop({
    type: MongooseSchema.Types.ObjectId,
    ref: 'SocialProfile',
    required: true,
  })
  profile: Types.ObjectId;

  @Prop({ required: true })
  platform: string;

  @Prop({ type: MongooseSchema.Types.ObjectId, ref: 'User', default: null })
  createdBy: Types.ObjectId | null;

  /** Started from the customer app (vs admin panel) — decides the return URL. */
  @Prop({
    type: MongooseSchema.Types.ObjectId,
    ref: 'Customer',
    default: null,
  })
  customer: Types.ObjectId | null;

  @Prop({
    type: String,
    enum: [...CONNECT_SESSION_STATUSES],
    default: 'pending',
  })
  status: string;

  @Prop({ type: String, default: '' })
  message: string;

  @Prop({
    type: MongooseSchema.Types.ObjectId,
    ref: 'SocialChannel',
    default: null,
  })
  channel: Types.ObjectId | null;

  @Prop({ type: Date, required: true })
  expiresAt: Date;
}

/** Local post store for TapGro-own flow (Zernio posts live in Zernio). */
export const SOCIAL_POST_STATUSES = [
  'draft',
  'scheduled',
  'publishing',
  'published',
  'partial',
  'failed',
  'cancelled',
] as const;

@Schema({ _id: false })
export class SocialPostPlatformResult {
  @Prop({ type: String, required: true })
  platform: string;

  @Prop({
    type: MongooseSchema.Types.ObjectId,
    ref: 'SocialChannel',
    required: true,
  })
  channel: Types.ObjectId;

  @Prop({ type: String, default: '' })
  providerAccountId: string;

  @Prop({ type: String, default: 'pending' })
  status: string;

  @Prop({ type: String, default: '' })
  platformPostId: string;

  @Prop({ type: String, default: '' })
  platformPostUrl: string;

  @Prop({ type: String, default: '' })
  errorMessage: string;
}
export const SocialPostPlatformResultSchema = SchemaFactory.createForClass(
  SocialPostPlatformResult,
);

@Schema({ timestamps: true })
export class SocialPost {
  @Prop({
    type: MongooseSchema.Types.ObjectId,
    ref: 'SocialProfile',
    required: true,
    index: true,
  })
  profile: Types.ObjectId;

  @Prop({ type: String, enum: [...SOCIAL_FLOW_MODES], default: 'tapgro' })
  flowMode: string;

  @Prop({ type: String, default: '' })
  title: string;

  @Prop({ type: String, default: '' })
  content: string;

  @Prop({
    type: [
      {
        type: { type: String, enum: ['image', 'video'], default: 'image' },
        url: { type: String, required: true },
      },
    ],
    default: [],
  })
  mediaItems: Array<{ type: string; url: string }>;

  @Prop({
    type: String,
    enum: [...SOCIAL_POST_STATUSES],
    default: 'draft',
    index: true,
  })
  status: string;

  @Prop({ type: Date, default: null, index: true })
  scheduledFor: Date | null;

  @Prop({ type: String, default: '' })
  timezone: string;

  @Prop({ type: [SocialPostPlatformResultSchema], default: [] })
  platforms: SocialPostPlatformResult[];

  @Prop({ type: Object, default: null })
  gbp: Record<string, unknown> | null;
}

export type SocialProfileDocument = HydratedDocument<SocialProfile>;
export type SocialChannelDocument = HydratedDocument<SocialChannel>;
export type SocialConnectSessionDocument =
  HydratedDocument<SocialConnectSession>;
export type SocialPostDocument = HydratedDocument<SocialPost>;

export const SocialProfileSchema = SchemaFactory.createForClass(SocialProfile);
export const SocialChannelSchema = SchemaFactory.createForClass(SocialChannel);
export const SocialConnectSessionSchema =
  SchemaFactory.createForClass(SocialConnectSession);
export const SocialPostSchema = SchemaFactory.createForClass(SocialPost);

SocialChannelSchema.index({ profile: 1, platform: 1 });
SocialProfileSchema.index({ customer: 1 }, { unique: true, sparse: true });
SocialPostSchema.index({ profile: 1, status: 1, scheduledFor: 1 });
// Sessions are only useful for a day
SocialConnectSessionSchema.index(
  { createdAt: 1 },
  { expireAfterSeconds: 86400 },
);

for (const schema of [
  SocialProfileSchema,
  SocialChannelSchema,
  SocialConnectSessionSchema,
  SocialPostSchema,
]) {
  schema.set('toJSON', mongooseTransform.toJSON);
  schema.set('toObject', mongooseTransform.toObject);
}
