import {
  BadRequestException,
  Injectable,
  Logger,
  NotFoundException,
  OnModuleInit,
} from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model, Types } from 'mongoose';
import {
  SocialChannel,
  SocialChannelDocument,
  SocialPost,
  SocialPostDocument,
} from '../../../db/schemas/social.schema';
import { SettingsService } from '../../settings/settings.service';
import { TAPGRO_OWN_PLATFORMS } from '../../../utils/platform.constants';
import { MetaClient } from './meta.client';
import { GoogleClient } from './google.client';
import { SocialTokenCrypto } from './token-crypto';
import type {
  FlowAccountHealth,
  FlowConnectedAccount,
  FlowPostResult,
  FlowReviewsResult,
} from './social-flow.types';

@Injectable()
export class TapgroFlowService implements OnModuleInit {
  private readonly logger = new Logger(TapgroFlowService.name);
  private schedulerStarted = false;

  constructor(
    @InjectModel(SocialChannel.name)
    private readonly channelModel: Model<SocialChannel>,
    @InjectModel(SocialPost.name)
    private readonly postModel: Model<SocialPost>,
    private readonly meta: MetaClient,
    private readonly google: GoogleClient,
    private readonly crypto: SocialTokenCrypto,
    private readonly settingsService: SettingsService,
  ) {}

  onModuleInit() {
    if (this.schedulerStarted) return;
    this.schedulerStarted = true;
    setInterval(() => {
      this.publishDueScheduledPosts().catch((err) =>
        this.logger.warn(
          `Scheduled post runner: ${err instanceof Error ? err.message : err}`,
        ),
      );
    }, 60_000);
  }

  assertPlatformSupported(slug: string) {
    if (!(TAPGRO_OWN_PLATFORMS as readonly string[]).includes(slug)) {
      throw new BadRequestException(
        `Platform "${slug}" is not supported in TapGro-own flow. Switch socialProvider.flowMode to zernio, or use facebook / instagram / google_business / meta_ads.`,
      );
    }
  }

  async getConnectAuthUrl(
    platform: string,
    redirectUri: string,
    state: string,
  ): Promise<string> {
    this.assertPlatformSupported(platform);
    if (platform === 'google_business') {
      const config = await this.settingsService.getSocialProviderConfig();
      return this.google.getAuthUrl(
        state,
        config.google?.redirectUri || redirectUri,
      );
    }
    return this.meta.getAuthUrl(
      redirectUri,
      state,
      platform === 'meta_ads' ? 'ads' : 'pages',
    );
  }

  async completeOAuth(opts: {
    platform: string;
    code: string;
    redirectUri: string;
  }): Promise<FlowConnectedAccount[]> {
    this.assertPlatformSupported(opts.platform);
    if (opts.platform === 'google_business') {
      const config = await this.settingsService.getSocialProviderConfig();
      const redirect =
        config.google?.redirectUri || opts.redirectUri;
      const tokens = await this.google.exchangeCode(opts.code, redirect);
      const accounts = await this.google.resolveLocations(tokens.accessToken);
      return accounts.map((a) => ({
        ...a,
        accessToken: tokens.accessToken,
        refreshToken: tokens.refreshToken,
        tokenExpiresAt: tokens.expiresAt,
      }));
    }

    const tokens = await this.meta.exchangeCode(opts.code, opts.redirectUri);
    if (opts.platform === 'meta_ads') {
      const accounts = await this.meta.resolveAdAccounts(tokens.accessToken);
      return accounts.map((a) => ({
        ...a,
        accessToken: tokens.accessToken,
        tokenExpiresAt: tokens.expiresAt,
      }));
    }
    return this.meta.resolveAccounts(
      tokens.accessToken,
      opts.platform as 'facebook' | 'instagram',
    );
  }

  async applyConnectedAccounts(
    profileId: Types.ObjectId,
    accounts: FlowConnectedAccount[],
  ): Promise<SocialChannelDocument[]> {
    const saved: SocialChannelDocument[] = [];
    for (const account of accounts) {
      const accessTokenEnc = account.accessToken
        ? this.crypto.encrypt(account.accessToken)
        : '';
      const refreshTokenEnc = account.refreshToken
        ? this.crypto.encrypt(account.refreshToken)
        : '';

      const channel = await this.channelModel.findOneAndUpdate(
        { providerAccountId: account.providerAccountId },
        {
          $set: {
            profile: profileId,
            platform: account.platform,
            providerPlatform: account.providerPlatform,
            username: account.username || '',
            displayName: account.displayName || '',
            avatarUrl: account.avatarUrl || '',
            status: 'connected',
            canPost: account.canPost !== false,
            canFetchAnalytics: account.canFetchAnalytics !== false,
            issues: [],
            connectedAt: new Date(),
            disconnectedAt: null,
            disconnectReason: '',
            flowMode: 'tapgro',
            accessTokenEnc,
            refreshTokenEnc,
            tokenExpiresAt: account.tokenExpiresAt || null,
            scopes: account.scopes || [],
            externalPageId: account.externalPageId || '',
            externalIgUserId: account.externalIgUserId || '',
            externalLocationName: account.externalLocationName || '',
            externalAccountId: account.externalAccountId || '',
            lastHealthAt: new Date(),
          },
        },
        { upsert: true, new: true, setDefaultsOnInsert: true },
      );
      saved.push(channel);
    }
    return saved;
  }

  async channelHealth(
    channel: SocialChannelDocument,
  ): Promise<FlowAccountHealth> {
    const token = await this.getAccessToken(channel);
    if (channel.platform === 'google_business') {
      try {
        if (channel.externalLocationName) {
          await this.google.getPerformance(token, channel.externalLocationName, {
            fromDate: new Date(Date.now() - 7 * 86400000)
              .toISOString()
              .slice(0, 10),
          });
        }
        return {
          accountId: channel.providerAccountId,
          status: 'healthy',
          canPost: true,
          canFetchAnalytics: true,
        };
      } catch (error) {
        return {
          accountId: channel.providerAccountId,
          status: 'error',
          canPost: false,
          canFetchAnalytics: false,
          needsReconnect: true,
          issues: [
            error instanceof Error ? error.message : 'Google token invalid',
          ],
        };
      }
    }

    const debug = await this.meta.debugToken(token);
    if (!debug.isValid) {
      return {
        accountId: channel.providerAccountId,
        status: 'error',
        canPost: false,
        canFetchAnalytics: false,
        needsReconnect: true,
        issues: ['Meta access token is invalid or expired'],
      };
    }
    return {
      accountId: channel.providerAccountId,
      status: 'healthy',
      canPost: true,
      canFetchAnalytics: true,
    };
  }

  async disconnectRemote(channel: SocialChannelDocument): Promise<void> {
    // Meta/Google do not always support server-side revoke for page tokens;
    // clearing local tokens is enough for TapGro-own.
    channel.set({
      accessTokenEnc: '',
      refreshTokenEnc: '',
      tokenExpiresAt: null,
    });
  }

  async createPost(opts: {
    profileId: Types.ObjectId;
    channels: SocialChannelDocument[];
    content?: string;
    title?: string;
    mediaItems?: Array<{ type: string; url: string }>;
    publishNow?: boolean;
    scheduledFor?: string;
    isDraft?: boolean;
    gbp?: Record<string, unknown>;
  }): Promise<FlowPostResult> {
    const publishNow = opts.isDraft
      ? false
      : opts.publishNow !== undefined
        ? opts.publishNow
        : !opts.scheduledFor;

    const scheduledFor =
      !publishNow && opts.scheduledFor
        ? new Date(opts.scheduledFor)
        : null;

    const post = await this.postModel.create({
      profile: opts.profileId,
      flowMode: 'tapgro',
      title: opts.title || '',
      content: opts.content || '',
      mediaItems: opts.mediaItems || [],
      status: opts.isDraft
        ? 'draft'
        : publishNow
          ? 'publishing'
          : 'scheduled',
      scheduledFor,
      gbp: opts.gbp || null,
      platforms: opts.channels.map((c) => ({
        platform: c.platform,
        channel: c._id,
        providerAccountId: c.providerAccountId,
        status: opts.isDraft ? 'draft' : publishNow ? 'publishing' : 'scheduled',
      })),
    });

    if (opts.isDraft || (!publishNow && scheduledFor)) {
      return this.toFlowPost(post);
    }

    await this.publishPostDocument(post);
    const fresh = await this.postModel.findById(post._id);
    return this.toFlowPost(fresh!);
  }

  async listPosts(filter: {
    profileId: Types.ObjectId;
    channelId?: string;
    status?: string;
    page?: number;
    limit?: number;
    search?: string;
  }) {
    const query: Record<string, unknown> = {
      profile: filter.profileId,
      flowMode: 'tapgro',
    };
    if (filter.status) query.status = filter.status;
    if (filter.channelId) {
      query['platforms.channel'] = new Types.ObjectId(filter.channelId);
    }
    if (filter.search) {
      query.content = { $regex: filter.search, $options: 'i' };
    }
    const limit = Math.min(Number(filter.limit) || 20, 100);
    const page = Math.max(Number(filter.page) || 1, 1);
    const [posts, total] = await Promise.all([
      this.postModel
        .find(query)
        .sort({ createdAt: -1 })
        .skip((page - 1) * limit)
        .limit(limit),
      this.postModel.countDocuments(query),
    ]);
    return {
      posts: posts.map((p) => this.toFlowPost(p)),
      pagination: { page, limit, total, nextCursor: null },
    };
  }

  async getPost(postId: string, profileId?: Types.ObjectId) {
    const post = Types.ObjectId.isValid(postId)
      ? await this.postModel.findById(postId)
      : null;
    if (!post || (profileId && !post.profile.equals(profileId))) {
      throw new NotFoundException('Post not found');
    }
    return this.toFlowPost(post);
  }

  async deletePost(postId: string, profileId?: Types.ObjectId) {
    const post = Types.ObjectId.isValid(postId)
      ? await this.postModel.findById(postId)
      : null;
    if (!post || (profileId && !post.profile.equals(profileId))) {
      throw new NotFoundException('Post not found');
    }
    if (post.status === 'published') {
      post.status = 'cancelled';
      await post.save();
      return { message: 'Post marked cancelled', post: this.toFlowPost(post) };
    }
    await post.deleteOne();
    return { message: 'Post deleted' };
  }

  async listReviews(
    channel: SocialChannelDocument,
    query: { pageSize?: number; pageToken?: string },
  ): Promise<FlowReviewsResult> {
    this.assertGbp(channel);
    const token = await this.getAccessToken(channel);
    const raw = (await this.google.listReviews(
      token,
      channel.externalAccountId,
      channel.externalLocationName,
      query,
    )) as {
      reviews?: Array<Record<string, unknown>>;
      averageRating?: number;
      totalReviewCount?: number;
      nextPageToken?: string;
    };
    return {
      success: true,
      accountId: channel.providerAccountId,
      locationId: channel.externalLocationName,
      reviews: (raw.reviews || []).map((r) => ({
        id: String(r.reviewId || r.name || '').split('/').pop(),
        name: r.name,
        rating: r.starRating
          ? { ONE: 1, TWO: 2, THREE: 3, FOUR: 4, FIVE: 5 }[
              String(r.starRating) as 'ONE'
            ] || 0
          : 0,
        starRating: r.starRating,
        comment: r.comment,
        createTime: r.createTime,
        updateTime: r.updateTime,
        reviewer: r.reviewer,
        reviewReply: r.reviewReply,
      })),
      averageRating: raw.averageRating,
      totalReviewCount: raw.totalReviewCount,
      nextPageToken: raw.nextPageToken || null,
    };
  }

  async getReview(
    channel: SocialChannelDocument,
    reviewId: string,
  ): Promise<FlowReviewsResult> {
    this.assertGbp(channel);
    const token = await this.getAccessToken(channel);
    const review = (await this.google.getReview(
      token,
      channel.externalAccountId,
      channel.externalLocationName,
      reviewId,
    )) as Record<string, unknown>;
    return {
      success: true,
      accountId: channel.providerAccountId,
      locationId: channel.externalLocationName,
      reviews: [review],
    };
  }

  async replyReview(
    channel: SocialChannelDocument,
    reviewId: string,
    comment: string,
  ) {
    this.assertGbp(channel);
    const token = await this.getAccessToken(channel);
    return this.google.replyToReview(
      token,
      channel.externalAccountId,
      channel.externalLocationName,
      reviewId,
      comment,
    );
  }

  async deleteReviewReply(channel: SocialChannelDocument, reviewId: string) {
    this.assertGbp(channel);
    const token = await this.getAccessToken(channel);
    return this.google.deleteReviewReply(
      token,
      channel.externalAccountId,
      channel.externalLocationName,
      reviewId,
    );
  }

  async getPerformance(
    channel: SocialChannelDocument,
    query: { fromDate?: string; toDate?: string; metrics?: string },
  ) {
    this.assertGbp(channel);
    const token = await this.getAccessToken(channel);
    return this.google.getPerformance(
      token,
      channel.externalLocationName,
      query,
    );
  }

  async getSearchKeywords(
    channel: SocialChannelDocument,
    query: { startMonth?: string; endMonth?: string; pageToken?: string },
  ) {
    this.assertGbp(channel);
    const token = await this.getAccessToken(channel);
    return this.google.getSearchKeywords(
      token,
      channel.externalLocationName,
      query,
    );
  }

  async getMetaInsights(
    channel: SocialChannelDocument,
    query: { fromDate?: string; toDate?: string; metrics?: string },
  ) {
    const token = await this.getAccessToken(channel);
    if (channel.platform === 'facebook') {
      if (!channel.externalPageId) {
        throw new BadRequestException('Facebook Page id missing — reconnect');
      }
      return this.meta.getFacebookPageInsights({
        pageId: channel.externalPageId,
        pageAccessToken: token,
        fromDate: query.fromDate,
        toDate: query.toDate,
        metrics: query.metrics,
      });
    }
    if (channel.platform === 'instagram') {
      if (!channel.externalIgUserId) {
        throw new BadRequestException('Instagram user id missing — reconnect');
      }
      return this.meta.getInstagramInsights({
        igUserId: channel.externalIgUserId,
        pageAccessToken: token,
        fromDate: query.fromDate,
        toDate: query.toDate,
        metrics: query.metrics,
      });
    }
    throw new BadRequestException(
      `Meta insights are only for facebook / instagram (got ${channel.platform})`,
    );
  }

  async findChannelWithTokens(id: string) {
    const channel = Types.ObjectId.isValid(id)
      ? await this.channelModel
          .findById(id)
          .select('+accessTokenEnc +refreshTokenEnc')
      : null;
    if (!channel) throw new NotFoundException('Channel not found');
    return channel;
  }

  private assertGbp(channel: SocialChannelDocument) {
    if (channel.platform !== 'google_business') {
      throw new BadRequestException(
        'Reviews and GBP analytics require a google_business channel',
      );
    }
    if (!channel.externalLocationName || !channel.externalAccountId) {
      throw new BadRequestException(
        'Google location is incomplete — reconnect Google Business',
      );
    }
  }

  private async getAccessToken(
    channel: SocialChannelDocument,
  ): Promise<string> {
    const withTokens =
      channel.accessTokenEnc !== undefined
        ? channel
        : await this.findChannelWithTokens(channel.id);

    let access = withTokens.accessTokenEnc
      ? this.crypto.decrypt(withTokens.accessTokenEnc)
      : '';
    if (!access) {
      throw new BadRequestException(
        'Channel has no access token — reconnect it under TapGro-own flow',
      );
    }

    const expired =
      withTokens.tokenExpiresAt &&
      withTokens.tokenExpiresAt.getTime() < Date.now() + 60_000;

    if (expired && withTokens.refreshTokenEnc && channel.platform === 'google_business') {
      const refresh = this.crypto.decrypt(withTokens.refreshTokenEnc);
      const renewed = await this.google.refreshAccessToken(refresh);
      access = renewed.accessToken;
      withTokens.accessTokenEnc = this.crypto.encrypt(access);
      withTokens.tokenExpiresAt = renewed.expiresAt;
      await withTokens.save();
    }

    return access;
  }

  private async publishPostDocument(post: SocialPostDocument) {
    const results = [...(post.platforms || [])];
    for (let i = 0; i < results.length; i++) {
      const target = results[i];
      try {
        const channel = await this.findChannelWithTokens(
          target.channel.toString(),
        );
        const published = await this.publishToChannel(channel, post);
        results[i] = {
          ...target,
          status: 'published',
          platformPostId: published.id || '',
          platformPostUrl: published.url || '',
          errorMessage: '',
        } as (typeof results)[number];
      } catch (error) {
        results[i] = {
          ...target,
          status: 'failed',
          errorMessage:
            error instanceof Error ? error.message : String(error),
        } as (typeof results)[number];
      }
    }
    post.platforms = results;
    const anyOk = results.some((r) => r.status === 'published');
    const anyFail = results.some((r) => r.status === 'failed');
    post.status = anyOk && anyFail ? 'partial' : anyOk ? 'published' : 'failed';
    await post.save();
  }

  private async publishToChannel(
    channel: SocialChannelDocument,
    post: SocialPostDocument,
  ): Promise<{ id?: string; url?: string }> {
    const token = await this.getAccessToken(channel);
    const mediaUrl = post.mediaItems?.[0]?.url;
    const content = post.content || '';

    if (channel.platform === 'facebook') {
      return this.meta.publishFacebookPagePost({
        pageId: channel.externalPageId,
        pageAccessToken: token,
        message: content,
        imageUrl: mediaUrl,
        scheduledFor: post.scheduledFor || undefined,
      });
    }

    if (channel.platform === 'instagram') {
      if (!mediaUrl) {
        throw new BadRequestException('Instagram posts require an image URL');
      }
      if (!channel.externalIgUserId) {
        throw new BadRequestException('Instagram user id missing — reconnect');
      }
      return this.meta.publishInstagramPost({
        igUserId: channel.externalIgUserId,
        pageAccessToken: token,
        imageUrl: mediaUrl,
        caption: content,
      });
    }

    if (channel.platform === 'google_business') {
      const gbp = (post.gbp || {}) as {
        topicType?: string;
        callToAction?: { type: string; url: string };
      };
      const created = await this.google.createLocalPost({
        accessToken: token,
        locationName: channel.externalLocationName,
        summary: content,
        mediaUrl,
        topicType: gbp.topicType,
        callToAction: gbp.callToAction,
      });
      return {
        id: created.name || '',
        url: created.searchUrl,
      };
    }

    throw new BadRequestException(
      `Unsupported platform for TapGro publish: ${channel.platform}`,
    );
  }

  private async publishDueScheduledPosts() {
    const due = await this.postModel
      .find({
        flowMode: 'tapgro',
        status: 'scheduled',
        scheduledFor: { $lte: new Date() },
      })
      .limit(10);
    for (const post of due) {
      post.status = 'publishing';
      await post.save();
      await this.publishPostDocument(post);
    }
  }

  private toFlowPost(post: SocialPostDocument): FlowPostResult {
    return {
      _id: post.id,
      status: post.status,
      platforms: (post.platforms || []).map((p) => ({
        platform: p.platform,
        accountId: p.providerAccountId,
        status: p.status,
        platformPostUrl: p.platformPostUrl || undefined,
        errorMessage: p.errorMessage || undefined,
      })),
    };
  }
}
