import {
  Body,
  Controller,
  Get,
  Param,
  Post,
  Put,
  Query,
  UseGuards,
} from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiOperation,
  ApiQuery,
  ApiTags,
} from '@nestjs/swagger';
import { JwtOnAuthGuard } from '../admin/guards/jwt-guard';
import { PermissionsGuard } from '../guards/permissions.guard';
import { RequirePermissions } from '../guards/permissions.decorator';
import { AdsService } from './ads.service';
import {
  BoostAdDto,
  CreateAdCampaignDto,
  UpdateAdStatusDto,
} from './dto/ads.dto';

@ApiTags('Meta Ads')
@ApiBearerAuth('backendBearerAuth')
@UseGuards(JwtOnAuthGuard, PermissionsGuard)
@Controller('/api/backend/v1/social/ads')
export class AdsController {
  constructor(private readonly adsService: AdsService) {}

  // ----- campaigns -----

  @RequirePermissions('read:channel')
  @Get('campaigns')
  @ApiOperation({ summary: 'List ad campaigns for a Meta Ads channel' })
  @ApiQuery({ name: 'channelId', required: true })
  @ApiQuery({ name: 'adAccountId', required: false })
  @ApiQuery({ name: 'fromDate', required: false })
  @ApiQuery({ name: 'toDate', required: false })
  @ApiQuery({ name: 'status', required: false })
  listCampaigns(
    @Query('channelId') channelId: string,
    @Query('adAccountId') adAccountId?: string,
    @Query('fromDate') fromDate?: string,
    @Query('toDate') toDate?: string,
    @Query('status') status?: string,
  ) {
    return this.adsService.listCampaigns(channelId, {
      adAccountId,
      fromDate,
      toDate,
      status,
    });
  }

  @RequirePermissions('create:channel')
  @Post('campaigns')
  @ApiOperation({ summary: 'Create an ad campaign' })
  createCampaign(@Body() dto: CreateAdCampaignDto) {
    return this.adsService.createCampaign(dto);
  }

  @RequirePermissions('read:channel')
  @Get('campaigns/:campaignId')
  @ApiOperation({ summary: 'Get campaign details' })
  @ApiQuery({ name: 'channelId', required: true })
  getCampaign(
    @Param('campaignId') campaignId: string,
    @Query('channelId') channelId: string,
  ) {
    return this.adsService.getCampaign(channelId, campaignId);
  }

  @RequirePermissions('update:channel')
  @Put('campaigns/:campaignId/status')
  @ApiOperation({ summary: 'Pause or activate a campaign' })
  @ApiQuery({ name: 'channelId', required: true })
  campaignStatus(
    @Param('campaignId') campaignId: string,
    @Query('channelId') channelId: string,
    @Body() dto: UpdateAdStatusDto,
  ) {
    return this.adsService.updateCampaignStatus(channelId, campaignId, dto);
  }

  // ----- ads -----

  @RequirePermissions('read:channel')
  @Get()
  @ApiOperation({ summary: 'List ads' })
  @ApiQuery({ name: 'channelId', required: true })
  @ApiQuery({ name: 'adAccountId', required: false })
  @ApiQuery({ name: 'campaignId', required: false })
  @ApiQuery({ name: 'fromDate', required: false })
  @ApiQuery({ name: 'toDate', required: false })
  @ApiQuery({ name: 'limit', required: false, type: Number })
  listAds(
    @Query('channelId') channelId: string,
    @Query('adAccountId') adAccountId?: string,
    @Query('campaignId') campaignId?: string,
    @Query('fromDate') fromDate?: string,
    @Query('toDate') toDate?: string,
    @Query('limit') limit?: number,
  ) {
    return this.adsService.listAds(channelId, {
      adAccountId,
      campaignId,
      fromDate,
      toDate,
      limit,
    });
  }

  @RequirePermissions('create:channel')
  @Post('boost')
  @ApiOperation({
    summary: 'Boost an organic post into a Meta ad (easiest create)',
    description:
      'Create post first (POST /social/posts), then boost with budget + goal. Meta may put the ad into review.',
  })
  boost(@Body() dto: BoostAdDto) {
    return this.adsService.boostPost(dto);
  }

  @RequirePermissions('read:channel')
  @Get('performance')
  @ApiOperation({ summary: 'Rank ads by performance' })
  @ApiQuery({ name: 'channelId', required: true })
  @ApiQuery({ name: 'fromDate', required: true })
  @ApiQuery({ name: 'toDate', required: true })
  @ApiQuery({ name: 'adAccountId', required: false })
  @ApiQuery({
    name: 'sortBy',
    required: false,
    enum: ['spend', 'impressions', 'clicks', 'conversions', 'roas'],
  })
  @ApiQuery({ name: 'limit', required: false, type: Number })
  performance(
    @Query('channelId') channelId: string,
    @Query('fromDate') fromDate: string,
    @Query('toDate') toDate: string,
    @Query('adAccountId') adAccountId?: string,
    @Query('sortBy') sortBy?: string,
    @Query('limit') limit?: number,
  ) {
    return this.adsService.listByPerformance(channelId, {
      fromDate,
      toDate,
      adAccountId,
      sortBy,
      limit,
    });
  }

  @RequirePermissions('read:channel')
  @Get(':adId')
  @ApiOperation({ summary: 'Get one ad (status + creative)' })
  @ApiQuery({ name: 'channelId', required: true })
  getAd(
    @Param('adId') adId: string,
    @Query('channelId') channelId: string,
  ) {
    return this.adsService.getAd(channelId, adId);
  }

  @RequirePermissions('read:channel')
  @Get(':adId/review')
  @ApiOperation({ summary: 'Meta ad review status' })
  @ApiQuery({ name: 'channelId', required: true })
  review(
    @Param('adId') adId: string,
    @Query('channelId') channelId: string,
  ) {
    return this.adsService.getAdReview(channelId, adId);
  }

  @RequirePermissions('read:channel')
  @Get(':adId/analytics')
  @ApiOperation({ summary: 'Per-ad analytics (spend, clicks, impressions…)' })
  @ApiQuery({ name: 'channelId', required: true })
  @ApiQuery({ name: 'fromDate', required: false })
  @ApiQuery({ name: 'toDate', required: false })
  @ApiQuery({ name: 'breakdowns', required: false })
  analytics(
    @Param('adId') adId: string,
    @Query('channelId') channelId: string,
    @Query('fromDate') fromDate?: string,
    @Query('toDate') toDate?: string,
    @Query('breakdowns') breakdowns?: string,
  ) {
    return this.adsService.getAdAnalytics(channelId, adId, {
      fromDate,
      toDate,
      breakdowns,
    });
  }

  @RequirePermissions('update:channel')
  @Put(':adId/status')
  @ApiOperation({ summary: 'Pause or activate an ad' })
  @ApiQuery({ name: 'channelId', required: true })
  status(
    @Param('adId') adId: string,
    @Query('channelId') channelId: string,
    @Body() dto: UpdateAdStatusDto,
  ) {
    return this.adsService.updateAdStatus(channelId, adId, dto);
  }
}
