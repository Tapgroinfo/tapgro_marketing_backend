import {
  BadRequestException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model, Types } from 'mongoose';
import {
  SocialChannel,
  SocialChannelDocument,
} from '../../db/schemas/social.schema';
import { ZernioClient } from './zernio.client';
import {
  BoostAdDto,
  CreateAdCampaignDto,
  UpdateAdStatusDto,
} from './dto/ads.dto';

@Injectable()
export class AdsService {
  constructor(
    @InjectModel(SocialChannel.name)
    private readonly channelModel: Model<SocialChannel>,
    private readonly zernio: ZernioClient,
  ) {}

  /** List Meta ad campaigns for a TapGro channel. */
  async listCampaigns(
    channelId: string,
    query: {
      adAccountId?: string;
      fromDate?: string;
      toDate?: string;
      status?: string;
    },
    scopeProfileId?: Types.ObjectId,
  ) {
    const channel = await this.requireAdsChannel(channelId, scopeProfileId);
    const data = await this.zernio.listAdCampaigns({
      accountId: channel.providerAccountId,
      ...(query.adAccountId ? { adAccountId: query.adAccountId } : {}),
      ...(query.fromDate ? { fromDate: query.fromDate } : {}),
      ...(query.toDate ? { toDate: query.toDate } : {}),
      ...(query.status ? { status: query.status } : {}),
    });
    return { success: true, data };
  }

  async getCampaign(
    channelId: string,
    campaignId: string,
    scopeProfileId?: Types.ObjectId,
  ) {
    const channel = await this.requireAdsChannel(channelId, scopeProfileId);
    const data = await this.zernio.getAdCampaignDetails(campaignId, {
      accountId: channel.providerAccountId,
    });
    return { success: true, data };
  }

  async createCampaign(dto: CreateAdCampaignDto, scopeProfileId?: Types.ObjectId) {
    const channel = await this.requireAdsChannel(dto.channelId, scopeProfileId);
    const body: Record<string, unknown> = {
      accountId: channel.providerAccountId,
      adAccountId: dto.adAccountId,
      name: dto.name,
      goal: dto.goal,
    };
    if (dto.budgetAmount) {
      body.budgetAmount = dto.budgetAmount;
      body.budgetType = dto.budgetType || 'daily';
    }
    const data = await this.zernio.createAdCampaign(body);
    return { success: true, message: 'Campaign created', data };
  }

  async updateCampaignStatus(
    channelId: string,
    campaignId: string,
    dto: UpdateAdStatusDto,
    scopeProfileId?: Types.ObjectId,
  ) {
    await this.requireAdsChannel(channelId, scopeProfileId);
    const data = await this.zernio.updateAdCampaignStatus(campaignId, {
      status: dto.status,
      platform: 'facebook',
    });
    return { success: true, message: `Campaign ${dto.status}`, data };
  }

  /** List ads (optional filters). */
  async listAds(
    channelId: string,
    query: {
      adAccountId?: string;
      campaignId?: string;
      fromDate?: string;
      toDate?: string;
      limit?: number;
    },
    scopeProfileId?: Types.ObjectId,
  ) {
    const channel = await this.requireAdsChannel(channelId, scopeProfileId);
    const data = await this.zernio.listAds({
      accountId: channel.providerAccountId,
      ...(query.adAccountId ? { adAccountId: query.adAccountId } : {}),
      ...(query.campaignId ? { campaignId: query.campaignId } : {}),
      ...(query.fromDate ? { fromDate: query.fromDate } : {}),
      ...(query.toDate ? { toDate: query.toDate } : {}),
      ...(query.limit ? { limit: Number(query.limit) } : {}),
    });
    return { success: true, data };
  }

  async getAd(
    channelId: string,
    adId: string,
    scopeProfileId?: Types.ObjectId,
  ) {
    const channel = await this.requireAdsChannel(channelId, scopeProfileId);
    const data = await this.zernio.getAd(adId, {
      accountId: channel.providerAccountId,
    });
    return { success: true, data };
  }

  /** Meta review status for one ad (pending / approved / rejected…). */
  async getAdReview(
    channelId: string,
    adId: string,
    scopeProfileId?: Types.ObjectId,
  ) {
    const channel = await this.requireAdsChannel(channelId, scopeProfileId);
    const data = await this.zernio.getAdReview(adId, {
      accountId: channel.providerAccountId,
    });
    return { success: true, data };
  }

  async getAdAnalytics(
    channelId: string,
    adId: string,
    query: { fromDate?: string; toDate?: string; breakdowns?: string },
    scopeProfileId?: Types.ObjectId,
  ) {
    const channel = await this.requireAdsChannel(channelId, scopeProfileId);
    const data = await this.zernio.getAdAnalytics(adId, {
      accountId: channel.providerAccountId,
      ...(query.fromDate ? { fromDate: query.fromDate } : {}),
      ...(query.toDate ? { toDate: query.toDate } : {}),
      ...(query.breakdowns ? { breakdowns: query.breakdowns } : {}),
    });
    return { success: true, data };
  }

  async updateAdStatus(
    channelId: string,
    adId: string,
    dto: UpdateAdStatusDto,
    scopeProfileId?: Types.ObjectId,
  ) {
    await this.requireAdsChannel(channelId, scopeProfileId);
    const data = await this.zernio.updateAdStatus(adId, dto.status);
    return { success: true, message: `Ad ${dto.status}`, data };
  }

  /**
   * Easiest create path for salons: boost an existing organic post into a Meta ad.
   */
  async boostPost(dto: BoostAdDto, scopeProfileId?: Types.ObjectId) {
    if (!dto.postId && !dto.platformPostId) {
      throw new BadRequestException('Send postId or platformPostId');
    }
    const channel = await this.requireAdsChannel(dto.channelId, scopeProfileId);
    const body: Record<string, unknown> = {
      accountId: channel.providerAccountId,
      adAccountId: dto.adAccountId,
      name: dto.name,
      goal: dto.goal,
      budgetAmount: dto.budgetAmount,
      budgetType: dto.budgetType || 'daily',
      ...(dto.postId ? { postId: dto.postId } : {}),
      ...(dto.platformPostId ? { platformPostId: dto.platformPostId } : {}),
    };
    if (dto.endDate) {
      body.schedule = { endDate: dto.endDate };
    }
    const data = await this.zernio.boostPost(body);
    return {
      success: true,
      message: 'Ad boost created — Meta may take it into review',
      data,
    };
  }

  async listByPerformance(
    channelId: string,
    query: {
      adAccountId?: string;
      fromDate: string;
      toDate: string;
      sortBy?: string;
      limit?: number;
    },
    scopeProfileId?: Types.ObjectId,
  ) {
    const channel = await this.requireAdsChannel(channelId, scopeProfileId);
    if (!query.fromDate || !query.toDate) {
      throw new BadRequestException('fromDate and toDate are required (YYYY-MM-DD)');
    }
    const data = await this.zernio.listAdsByPerformance({
      accountId: channel.providerAccountId,
      fromDate: query.fromDate,
      toDate: query.toDate,
      ...(query.adAccountId ? { adAccountId: query.adAccountId } : {}),
      ...(query.sortBy ? { sortBy: query.sortBy } : {}),
      ...(query.limit ? { limit: Number(query.limit) } : {}),
      platform: 'facebook',
    });
    return { success: true, data };
  }

  private async requireAdsChannel(
    channelId: string,
    scopeProfileId?: Types.ObjectId,
  ): Promise<SocialChannelDocument> {
    const channel = Types.ObjectId.isValid(channelId)
      ? await this.channelModel.findById(channelId)
      : null;
    if (!channel) throw new NotFoundException('Channel not found');
    if (scopeProfileId && !channel.profile.equals(scopeProfileId)) {
      throw new NotFoundException('Channel not found');
    }
    if (channel.status === 'disconnected') {
      throw new BadRequestException('Ads channel is disconnected — reconnect Meta Ads');
    }
    // Prefer meta_ads; allow facebook/instagram if they have ads scopes via same account.
    const allowed = ['meta_ads', 'facebook', 'instagram'];
    if (!allowed.includes(channel.platform)) {
      throw new BadRequestException(
        'Use a meta_ads (or Facebook/Instagram) channel. Connect Meta Ads first.',
      );
    }
    if (channel.flowMode === 'tapgro') {
      throw new BadRequestException(
        'Meta Ads APIs require socialProvider.flowMode=zernio (Zernio ads).',
      );
    }
    return channel;
  }
}
