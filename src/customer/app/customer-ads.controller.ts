import {
  Body,
  Controller,
  Get,
  NotFoundException,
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
import type { CustomerDocument } from '../../db/schemas/customer.schema';
import { SocialService } from '../../backend/social/social.service';
import { AdsService } from '../../backend/social/ads.service';
import {
  BoostAdDto,
  CreateAdCampaignDto,
  UpdateAdStatusDto,
} from '../../backend/social/dto/ads.dto';
import { CurrentCustomer, CustomerJwtGuard } from '../auth/customer-auth.guard';

@ApiTags('Customer Meta Ads')
@ApiBearerAuth('customerBearerAuth')
@UseGuards(CustomerJwtGuard)
@Controller('/api/customer/v1/ads')
export class CustomerAdsController {
  constructor(
    private readonly adsService: AdsService,
    private readonly socialService: SocialService,
  ) {}

  @Get('campaigns')
  @ApiOperation({ summary: 'List my ad campaigns' })
  @ApiQuery({ name: 'channelId', required: true })
  @ApiQuery({ name: 'adAccountId', required: false })
  @ApiQuery({ name: 'fromDate', required: false })
  @ApiQuery({ name: 'toDate', required: false })
  async listCampaigns(
    @CurrentCustomer() customer: CustomerDocument,
    @Query('channelId') channelId: string,
    @Query('adAccountId') adAccountId?: string,
    @Query('fromDate') fromDate?: string,
    @Query('toDate') toDate?: string,
  ) {
    const profile = await this.requireProfile(customer);
    return this.adsService.listCampaigns(
      channelId,
      { adAccountId, fromDate, toDate },
      profile._id,
    );
  }

  @Post('campaigns')
  @ApiOperation({ summary: 'Create an ad campaign' })
  async createCampaign(
    @CurrentCustomer() customer: CustomerDocument,
    @Body() dto: CreateAdCampaignDto,
  ) {
    const profile = await this.requireProfile(customer);
    return this.adsService.createCampaign(dto, profile._id);
  }

  @Get('campaigns/:campaignId')
  @ApiQuery({ name: 'channelId', required: true })
  async getCampaign(
    @CurrentCustomer() customer: CustomerDocument,
    @Param('campaignId') campaignId: string,
    @Query('channelId') channelId: string,
  ) {
    const profile = await this.requireProfile(customer);
    return this.adsService.getCampaign(channelId, campaignId, profile._id);
  }

  @Put('campaigns/:campaignId/status')
  @ApiQuery({ name: 'channelId', required: true })
  async campaignStatus(
    @CurrentCustomer() customer: CustomerDocument,
    @Param('campaignId') campaignId: string,
    @Query('channelId') channelId: string,
    @Body() dto: UpdateAdStatusDto,
  ) {
    const profile = await this.requireProfile(customer);
    return this.adsService.updateCampaignStatus(
      channelId,
      campaignId,
      dto,
      profile._id,
    );
  }

  @Get()
  @ApiOperation({ summary: 'List my ads' })
  @ApiQuery({ name: 'channelId', required: true })
  @ApiQuery({ name: 'adAccountId', required: false })
  @ApiQuery({ name: 'campaignId', required: false })
  @ApiQuery({ name: 'fromDate', required: false })
  @ApiQuery({ name: 'toDate', required: false })
  @ApiQuery({ name: 'limit', required: false, type: Number })
  async listAds(
    @CurrentCustomer() customer: CustomerDocument,
    @Query('channelId') channelId: string,
    @Query('adAccountId') adAccountId?: string,
    @Query('campaignId') campaignId?: string,
    @Query('fromDate') fromDate?: string,
    @Query('toDate') toDate?: string,
    @Query('limit') limit?: number,
  ) {
    const profile = await this.requireProfile(customer);
    return this.adsService.listAds(
      channelId,
      { adAccountId, campaignId, fromDate, toDate, limit },
      profile._id,
    );
  }

  @Post('boost')
  @ApiOperation({
    summary: 'Boost my post into a Meta ad',
    description: 'Easiest create path: publish a post, then boost it.',
  })
  async boost(
    @CurrentCustomer() customer: CustomerDocument,
    @Body() dto: BoostAdDto,
  ) {
    const profile = await this.requireProfile(customer);
    return this.adsService.boostPost(dto, profile._id);
  }

  @Get('performance')
  @ApiOperation({ summary: 'My ads ranked by performance' })
  @ApiQuery({ name: 'channelId', required: true })
  @ApiQuery({ name: 'fromDate', required: true })
  @ApiQuery({ name: 'toDate', required: true })
  @ApiQuery({ name: 'adAccountId', required: false })
  @ApiQuery({ name: 'sortBy', required: false })
  @ApiQuery({ name: 'limit', required: false, type: Number })
  async performance(
    @CurrentCustomer() customer: CustomerDocument,
    @Query('channelId') channelId: string,
    @Query('fromDate') fromDate: string,
    @Query('toDate') toDate: string,
    @Query('adAccountId') adAccountId?: string,
    @Query('sortBy') sortBy?: string,
    @Query('limit') limit?: number,
  ) {
    const profile = await this.requireProfile(customer);
    return this.adsService.listByPerformance(
      channelId,
      { fromDate, toDate, adAccountId, sortBy, limit },
      profile._id,
    );
  }

  @Get(':adId')
  @ApiQuery({ name: 'channelId', required: true })
  async getAd(
    @CurrentCustomer() customer: CustomerDocument,
    @Param('adId') adId: string,
    @Query('channelId') channelId: string,
  ) {
    const profile = await this.requireProfile(customer);
    return this.adsService.getAd(channelId, adId, profile._id);
  }

  @Get(':adId/review')
  @ApiOperation({ summary: 'Meta review status for my ad' })
  @ApiQuery({ name: 'channelId', required: true })
  async review(
    @CurrentCustomer() customer: CustomerDocument,
    @Param('adId') adId: string,
    @Query('channelId') channelId: string,
  ) {
    const profile = await this.requireProfile(customer);
    return this.adsService.getAdReview(channelId, adId, profile._id);
  }

  @Get(':adId/analytics')
  @ApiOperation({ summary: 'Analytics for one of my ads' })
  @ApiQuery({ name: 'channelId', required: true })
  @ApiQuery({ name: 'fromDate', required: false })
  @ApiQuery({ name: 'toDate', required: false })
  @ApiQuery({ name: 'breakdowns', required: false })
  async analytics(
    @CurrentCustomer() customer: CustomerDocument,
    @Param('adId') adId: string,
    @Query('channelId') channelId: string,
    @Query('fromDate') fromDate?: string,
    @Query('toDate') toDate?: string,
    @Query('breakdowns') breakdowns?: string,
  ) {
    const profile = await this.requireProfile(customer);
    return this.adsService.getAdAnalytics(
      channelId,
      adId,
      { fromDate, toDate, breakdowns },
      profile._id,
    );
  }

  @Put(':adId/status')
  @ApiQuery({ name: 'channelId', required: true })
  async status(
    @CurrentCustomer() customer: CustomerDocument,
    @Param('adId') adId: string,
    @Query('channelId') channelId: string,
    @Body() dto: UpdateAdStatusDto,
  ) {
    const profile = await this.requireProfile(customer);
    return this.adsService.updateAdStatus(channelId, adId, dto, profile._id);
  }

  private async requireProfile(customer: CustomerDocument) {
    const profile = await this.socialService.findCustomerProfile(customer.id);
    if (!profile) {
      throw new NotFoundException(
        'No social profile yet — connect Meta Ads first',
      );
    }
    return profile;
  }
}
