import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
  ArrayMinSize,
  IsArray,
  IsBoolean,
  IsIn,
  IsInt,
  IsISO8601,
  IsMongoId,
  IsNotEmpty,
  IsNumber,
  IsObject,
  IsOptional,
  IsString,
  IsUrl,
  Matches,
  MaxLength,
  Min,
  ValidateIf,
  ValidateNested,
} from 'class-validator';

export class CreateSocialProfileDto {
  @ApiProperty({
    example: 'Glow Salon — Andheri',
    description: 'Required. Same as Zernio “Profile Name”.',
  })
  @IsNotEmpty()
  @IsString()
  @MaxLength(100)
  name: string;

  @ApiPropertyOptional({
    example: 'Pilot salon in Andheri',
    description: 'Optional description (Zernio description).',
  })
  @IsOptional()
  @IsString()
  @MaxLength(500)
  description?: string;

  @ApiPropertyOptional({
    example: '#F8A5A5',
    description: 'Optional accent color hex (Zernio color picker).',
  })
  @IsOptional()
  @IsString()
  @Matches(/^#([0-9A-Fa-f]{3}|[0-9A-Fa-f]{6})$/, {
    message: 'color must be a hex like #F8A5A5',
  })
  color?: string;

  @ApiPropertyOptional({
    example: 'Asia/Kolkata',
    description:
      'IANA timezone for new posts (Zernio default timezone). Asia/Calcutta is accepted as an alias of Asia/Kolkata.',
  })
  @IsOptional()
  @IsString()
  @MaxLength(64)
  timezone?: string;

  @ApiPropertyOptional({
    description: 'Id in another TapGro system (e.g. salon id)',
  })
  @IsOptional()
  @IsString()
  externalRef?: string;

  @ApiPropertyOptional({
    description:
      'Link this Zernio profile to a customer-app user (one profile per customer).',
    example: '665f1c0a9e2b5af0012ab34cd',
  })
  @IsOptional()
  @IsMongoId()
  customerId?: string;
}

export class UpdateSocialProfileDto {
  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @IsNotEmpty()
  @MaxLength(100)
  name?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(500)
  description?: string;

  @ApiPropertyOptional({ example: '#F8A5A5' })
  @IsOptional()
  @IsString()
  @Matches(/^#([0-9A-Fa-f]{3}|[0-9A-Fa-f]{6})$/, {
    message: 'color must be a hex like #F8A5A5',
  })
  color?: string;

  @ApiPropertyOptional({ example: 'Asia/Kolkata' })
  @IsOptional()
  @IsString()
  @MaxLength(64)
  timezone?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  externalRef?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsBoolean()
  isActive?: boolean;

  @ApiPropertyOptional({
    description:
      'Attach / reassign the profile to a customer. Send null to unlink.',
    nullable: true,
  })
  @IsOptional()
  @ValidateIf((_, v) => v !== null && v !== undefined && v !== '')
  @IsMongoId()
  customerId?: string | null;
}

export class ConnectChannelDto {
  @ApiProperty({
    example: 'instagram',
    description:
      'Platform slug from GET /platforms (facebook, instagram, google_business, youtube, meta_ads…). Must be active.',
  })
  @IsNotEmpty()
  @IsString()
  platform: string;
}

export class TestChannelDto {
  @ApiProperty({
    enum: ['health', 'post'],
    description:
      'health = token / permission check (safe). post = publishes a REAL public post on the channel.',
  })
  @IsIn(['health', 'post'])
  mode: 'health' | 'post';

  @ApiPropertyOptional({ example: 'Test post from TapGro ✅' })
  @ValidateIf((o: TestChannelDto) => o.mode === 'post')
  @IsNotEmpty({ message: 'content is required for a test post' })
  @IsString()
  @MaxLength(2000)
  content?: string;

  @ApiPropertyOptional({
    description:
      'Public image/video URL (required for Instagram; video required for YouTube/TikTok)',
  })
  @IsOptional()
  @IsUrl({ require_protocol: true })
  mediaUrl?: string;

  @ApiPropertyOptional({ enum: ['image', 'video'], default: 'image' })
  @IsOptional()
  @IsIn(['image', 'video'])
  mediaType?: 'image' | 'video';

  @ApiPropertyOptional({
    description: 'Must be true for mode=post — the post is published publicly.',
  })
  @ValidateIf((o: TestChannelDto) => o.mode === 'post')
  @IsIn([true], {
    message: 'Set confirmPublish=true to publish a real test post',
  })
  confirmPublish?: boolean;
}

export class SocialMediaItemDto {
  @ApiProperty({ enum: ['image', 'video'], default: 'image' })
  @IsIn(['image', 'video'])
  type: 'image' | 'video';

  @ApiProperty({
    example: 'https://cdn.example.com/post.jpg',
    description: 'Public HTTPS URL (upload via POST /media/presign first)',
  })
  @IsUrl({ require_protocol: true })
  url: string;
}

export class GbpCallToActionDto {
  @ApiProperty({
    enum: ['LEARN_MORE', 'BOOK', 'ORDER', 'SHOP', 'SIGN_UP', 'CALL'],
  })
  @IsIn(['LEARN_MORE', 'BOOK', 'ORDER', 'SHOP', 'SIGN_UP', 'CALL'])
  type: 'LEARN_MORE' | 'BOOK' | 'ORDER' | 'SHOP' | 'SIGN_UP' | 'CALL';

  @ApiProperty({ example: 'https://tapgro.com/book' })
  @IsUrl({ require_protocol: true })
  url: string;
}

/** Optional Google Business Profile extras applied to google_business targets. */
export class GbpPostOptionsDto {
  @ApiPropertyOptional({ enum: ['STANDARD', 'EVENT', 'OFFER'], default: 'STANDARD' })
  @IsOptional()
  @IsIn(['STANDARD', 'EVENT', 'OFFER'])
  topicType?: 'STANDARD' | 'EVENT' | 'OFFER';

  @ApiPropertyOptional({ type: GbpCallToActionDto })
  @IsOptional()
  @ValidateNested()
  @Type(() => GbpCallToActionDto)
  callToAction?: GbpCallToActionDto;

  @ApiPropertyOptional({
    description:
      'Required when topicType=EVENT. Pass Zernio event object (title + schedule).',
  })
  @IsOptional()
  @IsObject()
  event?: Record<string, unknown>;

  @ApiPropertyOptional({
    description:
      'Required when topicType=OFFER. Pass Zernio offer object (couponCode, redeemOnlineUrl, terms….).',
  })
  @IsOptional()
  @IsObject()
  offer?: Record<string, unknown>;

  @ApiPropertyOptional({ example: 'en' })
  @IsOptional()
  @IsString()
  @MaxLength(16)
  languageCode?: string;
}

export class CreateSocialPostDto {
  @ApiProperty({
    type: [String],
    example: ['665f1c0a9e2b5af0012ab34cd'],
    description: 'TapGro SocialChannel ids to publish to (same profile).',
  })
  @IsArray()
  @ArrayMinSize(1)
  @IsMongoId({ each: true })
  channelIds: string[];

  @ApiPropertyOptional({ example: 'Weekend glow-up special ✨' })
  @IsOptional()
  @IsString()
  @MaxLength(5000)
  content?: string;

  @ApiPropertyOptional({ example: 'Weekend offer' })
  @IsOptional()
  @IsString()
  @MaxLength(200)
  title?: string;

  @ApiPropertyOptional({ type: [SocialMediaItemDto] })
  @IsOptional()
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => SocialMediaItemDto)
  mediaItems?: SocialMediaItemDto[];

  @ApiPropertyOptional({
    description: 'Publish immediately (takes precedence over scheduledFor).',
    default: true,
  })
  @IsOptional()
  @IsBoolean()
  publishNow?: boolean;

  @ApiPropertyOptional({
    example: '2026-12-01T10:00:00+05:30',
    description:
      'ISO 8601 schedule time. Required when publishNow is false and not a draft.',
  })
  @IsOptional()
  @IsISO8601()
  scheduledFor?: string;

  @ApiPropertyOptional({ description: 'Save as draft (no publish).' })
  @IsOptional()
  @IsBoolean()
  isDraft?: boolean;

  @ApiPropertyOptional({ type: GbpPostOptionsDto })
  @IsOptional()
  @ValidateNested()
  @Type(() => GbpPostOptionsDto)
  gbp?: GbpPostOptionsDto;
}

export class MediaPresignDto {
  @ApiProperty({ example: 'post-hero.jpg' })
  @IsNotEmpty()
  @IsString()
  @MaxLength(255)
  filename: string;

  @ApiProperty({
    example: 'image/jpeg',
    description: 'MIME type (image/jpeg, image/png, video/mp4, …)',
  })
  @IsNotEmpty()
  @IsString()
  @MaxLength(100)
  contentType: string;

  @ApiPropertyOptional({ description: 'File size in bytes (max 5GB)' })
  @IsOptional()
  @IsNumber()
  @IsInt()
  @Min(1)
  size?: number;
}

export class ReplyGbpReviewDto {
  @ApiProperty({
    example: 'Thank you for visiting Glow Salon — we loved having you!',
  })
  @IsNotEmpty()
  @IsString()
  @MaxLength(4000)
  comment: string;
}

/** Optional context when generating reply suggestions without fetching the review. */
export class SuggestReviewReplyDto {
  @ApiPropertyOptional({ example: 5, description: '1–5 star rating' })
  @IsOptional()
  @IsInt()
  @Min(1)
  rating?: number;

  @ApiPropertyOptional({ example: 'Loved the facial!' })
  @IsOptional()
  @IsString()
  @MaxLength(4000)
  reviewText?: string;

  @ApiPropertyOptional({ example: 'Priya', description: 'Reviewer first name' })
  @IsOptional()
  @IsString()
  @MaxLength(100)
  reviewerName?: string;

  @ApiPropertyOptional({ example: 'Glow Salon' })
  @IsOptional()
  @IsString()
  @MaxLength(100)
  businessName?: string;
}
