import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import {
  IsIn,
  IsMongoId,
  IsNotEmpty,
  IsNumber,
  IsOptional,
  IsString,
  MaxLength,
  Min,
} from 'class-validator';

const AD_GOALS = [
  'engagement',
  'traffic',
  'awareness',
  'video_views',
  'lead_generation',
  'conversions',
  'app_promotion',
] as const;

export class BoostAdDto {
  @ApiProperty({
    description: 'TapGro SocialChannel id for meta_ads (or facebook/instagram with ads)',
    example: '665f1c0a9e2b5af0012ab34cd',
  })
  @IsMongoId()
  channelId: string;

  @ApiProperty({
    example: 'act_1234567890',
    description: 'Meta ad account id (act_…)',
  })
  @IsNotEmpty()
  @IsString()
  @MaxLength(64)
  adAccountId: string;

  @ApiProperty({ example: 'Weekend glow offer boost' })
  @IsNotEmpty()
  @IsString()
  @MaxLength(200)
  name: string;

  @ApiProperty({ enum: AD_GOALS, example: 'engagement' })
  @IsIn([...AD_GOALS])
  goal: (typeof AD_GOALS)[number];

  @ApiPropertyOptional({
    description: 'Zernio / TapGro post id from POST /posts (preferred)',
  })
  @IsOptional()
  @IsString()
  postId?: string;

  @ApiPropertyOptional({
    description: 'Platform post id (Facebook pageId_postId or IG media id)',
  })
  @IsOptional()
  @IsString()
  platformPostId?: string;

  @ApiProperty({ example: 500, description: 'Budget in whole currency units (e.g. INR)' })
  @IsNumber()
  @Min(1)
  budgetAmount: number;

  @ApiPropertyOptional({ enum: ['daily', 'lifetime'], default: 'daily' })
  @IsOptional()
  @IsIn(['daily', 'lifetime'])
  budgetType?: 'daily' | 'lifetime';

  @ApiPropertyOptional({
    example: '2026-12-10',
    description: 'Schedule end date YYYY-MM-DD (required for lifetime budget)',
  })
  @IsOptional()
  @IsString()
  endDate?: string;
}

export class CreateAdCampaignDto {
  @ApiProperty({ description: 'TapGro meta_ads channel id' })
  @IsMongoId()
  channelId: string;

  @ApiProperty({ example: 'act_1234567890' })
  @IsNotEmpty()
  @IsString()
  adAccountId: string;

  @ApiProperty({ example: 'March leads campaign' })
  @IsNotEmpty()
  @IsString()
  @MaxLength(200)
  name: string;

  @ApiProperty({ enum: AD_GOALS, example: 'lead_generation' })
  @IsIn([...AD_GOALS])
  goal: (typeof AD_GOALS)[number];

  @ApiPropertyOptional({ example: 1000, description: 'Campaign budget (whole units)' })
  @IsOptional()
  @IsNumber()
  @Min(1)
  budgetAmount?: number;

  @ApiPropertyOptional({ enum: ['daily', 'lifetime'] })
  @IsOptional()
  @IsIn(['daily', 'lifetime'])
  budgetType?: 'daily' | 'lifetime';
}

export class UpdateAdStatusDto {
  @ApiProperty({ enum: ['active', 'paused'] })
  @IsIn(['active', 'paused'])
  status: 'active' | 'paused';
}
