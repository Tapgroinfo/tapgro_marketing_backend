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
  SocialPost,
} from '../../db/schemas/social.schema';
import { ZernioClient } from './zernio.client';
import { MetaClient } from './providers/meta.client';
import { SocialTokenCrypto } from './providers/token-crypto';
import { SocialFlowFactory } from './providers/social-flow.factory';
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
    @InjectModel(SocialPost.name)
    private readonly postModel: Model<SocialPost>,
    private readonly zernio: ZernioClient,
    private readonly meta: MetaClient,
    private readonly crypto: SocialTokenCrypto,
    private readonly flowFactory: SocialFlowFactory,
  ) {}

  async listCampaigns(
    channelId: string,
    query: {
      adAccountId?: string;
      fromDate?: string;
      toDate?: string;
      status?: string;
      limit?: number;
    },
    scopeProfileId?: Types.ObjectId,
  ) {
    const channel = await this.requireAdsChannel(channelId, scopeProfileId);
    if (this.isTapgro(channel)) {
      const { token, adAccountId } = await this.tapgroCreds(
        channel,
        query.adAccountId,
      );
      const data = await this.meta.listAdCampaigns({
        accessToken: token,
        adAccountId,
        limit: query.limit,
      });
      return { success: true, data: { source: 'tapgro', ...data } };
    }
    const data = await this.zernio.listAdCampaigns({
      accountId: channel.providerAccountId,
      ...(query.adAccountId ? { adAccountId: query.adAccountId } : {}),
      ...(query.fromDate ? { fromDate: query.fromDate } : {}),
      ...(query.toDate ? { toDate: query.toDate } : {}),
      ...(query.status ? { status: query.status } : {}),
    });
    return { success: true, data: { source: 'zernio', ...data } };
  }

  async getCampaign(
    channelId: string,
    campaignId: string,
    scopeProfileId?: Types.ObjectId,
  ) {
    const channel = await this.requireAdsChannel(channelId, scopeProfileId);
    if (this.isTapgro(channel)) {
      const { token } = await this.tapgroCreds(channel);
      const data = await this.meta.getAdCampaign({
        accessToken: token,
        campaignId,
      });
      return { success: true, data: { source: 'tapgro', ...data } };
    }
    const data = await this.zernio.getAdCampaignDetails(campaignId, {
      accountId: channel.providerAccountId,
    });
    return { success: true, data: { source: 'zernio', ...data } };
  }

  async createCampaign(
    dto: CreateAdCampaignDto,
    scopeProfileId?: Types.ObjectId,
  ) {
    const channel = await this.requireAdsChannel(dto.channelId, scopeProfileId);
    if (this.isTapgro(channel)) {
      const { token, adAccountId } = await this.tapgroCreds(
        channel,
        dto.adAccountId,
      );
      const data = await this.meta.createAdCampaign({
        accessToken: token,
        adAccountId,
        name: dto.name,
        goal: dto.goal,
        budgetAmount: dto.budgetAmount,
        budgetType: dto.budgetType || 'daily',
        status: 'PAUSED',
      });
      return {
        success: true,
        message: 'Campaign created (PAUSED)',
        data: { source: 'tapgro', ...data },
      };
    }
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
    return { success: true, message: 'Campaign created', data: { source: 'zernio', ...data } };
  }

  async updateCampaignStatus(
    channelId: string,
    campaignId: string,
    dto: UpdateAdStatusDto,
    scopeProfileId?: Types.ObjectId,
  ) {
    const channel = await this.requireAdsChannel(channelId, scopeProfileId);
    if (this.isTapgro(channel)) {
      const { token } = await this.tapgroCreds(channel);
      const data = await this.meta.updateCampaignStatus({
        accessToken: token,
        campaignId,
        status: dto.status === 'active' ? 'ACTIVE' : 'PAUSED',
      });
      return {
        success: true,
        message: `Campaign ${dto.status}`,
        data: { source: 'tapgro', ...data },
      };
    }
    const data = await this.zernio.updateAdCampaignStatus(campaignId, {
      status: dto.status,
      platform: 'facebook',
    });
    return {
      success: true,
      message: `Campaign ${dto.status}`,
      data: { source: 'zernio', ...data },
    };
  }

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
    if (this.isTapgro(channel)) {
      const { token, adAccountId } = await this.tapgroCreds(
        channel,
        query.adAccountId,
      );
      const data = await this.meta.listAds({
        accessToken: token,
        adAccountId,
        campaignId: query.campaignId,
        limit: query.limit,
      });
      return { success: true, data: { source: 'tapgro', ...data } };
    }
    const data = await this.zernio.listAds({
      accountId: channel.providerAccountId,
      ...(query.adAccountId ? { adAccountId: query.adAccountId } : {}),
      ...(query.campaignId ? { campaignId: query.campaignId } : {}),
      ...(query.fromDate ? { fromDate: query.fromDate } : {}),
      ...(query.toDate ? { toDate: query.toDate } : {}),
      ...(query.limit ? { limit: Number(query.limit) } : {}),
    });
    return { success: true, data: { source: 'zernio', ...data } };
  }

  async getAd(
    channelId: string,
    adId: string,
    scopeProfileId?: Types.ObjectId,
  ) {
    const channel = await this.requireAdsChannel(channelId, scopeProfileId);
    if (this.isTapgro(channel)) {
      const { token } = await this.tapgroCreds(channel);
      const data = await this.meta.getAd({ accessToken: token, adId });
      return { success: true, data: { source: 'tapgro', ...data } };
    }
    const data = await this.zernio.getAd(adId, {
      accountId: channel.providerAccountId,
    });
    return { success: true, data: { source: 'zernio', ...data } };
  }

  async getAdReview(
    channelId: string,
    adId: string,
    scopeProfileId?: Types.ObjectId,
  ) {
    const channel = await this.requireAdsChannel(channelId, scopeProfileId);
    if (this.isTapgro(channel)) {
      const { token } = await this.tapgroCreds(channel);
      const data = await this.meta.getAdReview({ accessToken: token, adId });
      return { success: true, data };
    }
    const data = await this.zernio.getAdReview(adId, {
      accountId: channel.providerAccountId,
    });
    return { success: true, data: { source: 'zernio', ...data } };
  }

  async getAdAnalytics(
    channelId: string,
    adId: string,
    query: { fromDate?: string; toDate?: string; breakdowns?: string },
    scopeProfileId?: Types.ObjectId,
  ) {
    const channel = await this.requireAdsChannel(channelId, scopeProfileId);
    if (this.isTapgro(channel)) {
      const { token } = await this.tapgroCreds(channel);
      const data = await this.meta.getAdInsights({
        accessToken: token,
        adId,
        fromDate: query.fromDate,
        toDate: query.toDate,
      });
      return { success: true, data: { source: 'tapgro', ...data } };
    }
    const data = await this.zernio.getAdAnalytics(adId, {
      accountId: channel.providerAccountId,
      ...(query.fromDate ? { fromDate: query.fromDate } : {}),
      ...(query.toDate ? { toDate: query.toDate } : {}),
      ...(query.breakdowns ? { breakdowns: query.breakdowns } : {}),
    });
    return { success: true, data: { source: 'zernio', ...data } };
  }

  async updateAdStatus(
    channelId: string,
    adId: string,
    dto: UpdateAdStatusDto,
    scopeProfileId?: Types.ObjectId,
  ) {
    const channel = await this.requireAdsChannel(channelId, scopeProfileId);
    if (this.isTapgro(channel)) {
      const { token } = await this.tapgroCreds(channel);
      const data = await this.meta.updateAdStatus({
        accessToken: token,
        adId,
        status: dto.status === 'active' ? 'ACTIVE' : 'PAUSED',
      });
      return {
        success: true,
        message: `Ad ${dto.status}`,
        data: { source: 'tapgro', ...data },
      };
    }
    const data = await this.zernio.updateAdStatus(adId, dto.status);
    return {
      success: true,
      message: `Ad ${dto.status}`,
      data: { source: 'zernio', ...data },
    };
  }

  async boostPost(dto: BoostAdDto, scopeProfileId?: Types.ObjectId) {
    if (!dto.postId && !dto.platformPostId) {
      throw new BadRequestException('Send postId or platformPostId');
    }
    const channel = await this.requireAdsChannel(dto.channelId, scopeProfileId);

    if (this.isTapgro(channel)) {
      const { token, adAccountId } = await this.tapgroCreds(
        channel,
        dto.adAccountId,
      );
      let objectStoryId = dto.platformPostId || '';
      if (!objectStoryId && dto.postId) {
        objectStoryId = await this.resolvePlatformPostId(
          dto.postId,
          scopeProfileId || channel.profile,
        );
      }
      if (!objectStoryId) {
        throw new BadRequestException(
          'Could not resolve platform post id. Send platformPostId (pageId_postId).',
        );
      }
      const pageId =
        channel.externalPageId ||
        (objectStoryId.includes('_') ? objectStoryId.split('_')[0] : '');
      if (!pageId) {
        throw new BadRequestException(
          'No Facebook Page linked on this Meta Ads channel. Reconnect meta_ads (needs a Page) or pass platformPostId as pageId_postId.',
        );
      }
      const data = await this.meta.boostPagePost({
        accessToken: token,
        adAccountId,
        pageId,
        objectStoryId,
        name: dto.name,
        goal: dto.goal,
        budgetAmount: dto.budgetAmount,
        budgetType: dto.budgetType || 'daily',
      });
      return {
        success: true,
        message:
          'Ad boost created (PAUSED). Activate when ready — Meta may review it.',
        data,
      };
    }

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
      data: { source: 'zernio', ...data },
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
      throw new BadRequestException(
        'fromDate and toDate are required (YYYY-MM-DD)',
      );
    }
    if (this.isTapgro(channel)) {
      const { token, adAccountId } = await this.tapgroCreds(
        channel,
        query.adAccountId,
      );
      const data = await this.meta.listAdsBySpend({
        accessToken: token,
        adAccountId,
        fromDate: query.fromDate,
        toDate: query.toDate,
        limit: query.limit,
      });
      return { success: true, data: { source: 'tapgro', ...data } };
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
    return { success: true, data: { source: 'zernio', ...data } };
  }

  private isTapgro(channel: SocialChannelDocument) {
    return this.flowFactory.resolveChannelFlowMode(channel) === 'tapgro';
  }

  private async tapgroCreds(
    channel: SocialChannelDocument,
    adAccountIdOverride?: string,
  ) {
    const withTokens = await this.channelModel
      .findById(channel._id)
      .select('+accessTokenEnc +refreshTokenEnc');
    if (!withTokens?.accessTokenEnc) {
      throw new BadRequestException(
        'Meta Ads token missing — reconnect meta_ads under TapGro-own flow',
      );
    }
    const token = this.crypto.decrypt(withTokens.accessTokenEnc);
    const adAccountId =
      adAccountIdOverride ||
      withTokens.externalAccountId ||
      channel.externalAccountId;
    if (!adAccountId) {
      throw new BadRequestException(
        'adAccountId required (e.g. act_123). Pass it in the request or reconnect meta_ads.',
      );
    }
    return { token, adAccountId };
  }

  private async resolvePlatformPostId(
    postId: string,
    profileId: Types.ObjectId,
  ) {
    if (!Types.ObjectId.isValid(postId)) return postId;
    const post = await this.postModel.findById(postId);
    if (!post || !post.profile.equals(profileId)) {
      throw new NotFoundException('Post not found for boost');
    }
    const published = (post.platforms || []).find(
      (p) =>
        p.status === 'published' &&
        (p.platform === 'facebook' || p.platformPostId),
    );
    const story =
      published?.platformPostId ||
      (post.platforms || []).find((p) => p.platformPostId)?.platformPostId;
    if (!story) {
      throw new BadRequestException(
        'This local post has no Facebook platformPostId. Boost with platformPostId (pageId_postId) instead.',
      );
    }
    return story;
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
      throw new BadRequestException(
        'Ads channel is disconnected — reconnect Meta Ads',
      );
    }
    const allowed = ['meta_ads', 'facebook', 'instagram'];
    if (!allowed.includes(channel.platform)) {
      throw new BadRequestException(
        'Use a meta_ads (or Facebook/Instagram) channel. Connect Meta Ads first.',
      );
    }
    return channel;
  }
}
