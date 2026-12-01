import {
  Body,
  Controller,
  Delete,
  Get,
  NotFoundException,
  Param,
  ParseBoolPipe,
  Post,
  Query,
  UseGuards,
} from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import {
  ApiBearerAuth,
  ApiOperation,
  ApiQuery,
  ApiTags,
} from '@nestjs/swagger';
import { Model } from 'mongoose';
import type { CustomerDocument } from '../../db/schemas/customer.schema';
import { Platform } from '../../db/schemas/platform.schema';
import { SocialService } from '../../backend/social/social.service';
import {
  ConnectChannelDto,
  CreateSocialPostDto,
  MediaPresignDto,
  ReplyGbpReviewDto,
  SuggestReviewReplyDto,
  TestChannelDto,
} from '../../backend/social/dto/social.dto';
import { CurrentCustomer, CustomerJwtGuard } from '../auth/customer-auth.guard';

@ApiTags('Customer Social Channels')
@ApiBearerAuth('customerBearerAuth')
@UseGuards(CustomerJwtGuard)
@Controller('/api/customer/v1')
export class CustomerSocialController {
  constructor(
    private readonly socialService: SocialService,
    @InjectModel(Platform.name) private readonly platformModel: Model<Platform>,
  ) {}

  @Get('platforms')
  @ApiOperation({
    summary: 'Active platforms + my connection on each',
    description:
      'Only platforms an admin enabled. `connected` lists my channels on that platform; `canConnect` is false when one is already connected and healthy.',
  })
  async platforms(@CurrentCustomer() customer: CustomerDocument) {
    const [platforms, profile] = await Promise.all([
      this.platformModel
        .find({ isActive: true, isDeleted: false })
        .select('name slug description iconUrl capabilities sortOrder')
        .sort({ sortOrder: 1, name: 1 }),
      this.socialService.findCustomerProfile(customer.id),
    ]);
    const channels = profile
      ? await this.socialService.findProfileChannels(profile._id)
      : [];

    return {
      success: true,
      data: platforms.map((p) => {
        const mine = channels.filter((c) => c.platform === p.slug);
        return {
          ...p.toJSON(),
          connected: mine.map((c) => ({
            id: c.id,
            username: c.username,
            displayName: c.displayName,
            avatarUrl: c.avatarUrl,
            status: c.status,
          })),
          needsReconnect: mine.some((c) => c.status === 'needs_reconnect'),
        };
      }),
    };
  }

  @Get('channels')
  @ApiQuery({ name: 'includeDisconnected', required: false, type: Boolean })
  async channels(
    @CurrentCustomer() customer: CustomerDocument,
    @Query('includeDisconnected', new ParseBoolPipe({ optional: true }))
    includeDisconnected?: boolean,
  ) {
    const profile = await this.socialService.findCustomerProfile(customer.id);
    return {
      success: true,
      data: profile
        ? await this.socialService.findProfileChannels(
            profile._id,
            includeDisconnected,
          )
        : [],
    };
  }

  @Post('channels/connect')
  @ApiOperation({
    summary: 'Connect (or reconnect) a platform',
    description:
      'Returns authUrl — open it in an in-app browser / new tab. The user logs in to Facebook / Google / Instagram and picks the Page or location. The browser then returns to settings.socialProvider.customerRedirectUrl (?social_connect=success|error&channelId=…). Poll GET /channels/connect/{session} if needed.',
  })
  async connect(
    @CurrentCustomer() customer: CustomerDocument,
    @Body() dto: ConnectChannelDto,
  ) {
    const profile = await this.socialService.getOrCreateCustomerProfile({
      id: customer.id,
      name: customer.name,
      businessName: customer.businessName,
      mobile: customer.mobile,
    });
    return this.socialService.startConnect(profile.id, dto.platform, {
      customerId: customer.id,
    });
  }

  @Get('channels/connect/:session')
  @ApiOperation({ summary: 'Connect status: pending | connected | failed' })
  async connectStatus(
    @CurrentCustomer() customer: CustomerDocument,
    @Param('session') session: string,
  ) {
    const data = await this.socialService.getConnectSession(session);
    if (!data.customer?.equals(customer._id)) {
      throw new NotFoundException('Connect session not found');
    }
    return {
      success: true,
      data: {
        status: data.status,
        platform: data.platform,
        message: data.message,
        channel: data.channel,
        expiresAt: data.expiresAt,
      },
    };
  }

  @Post('channels/sync')
  @ApiOperation({ summary: 'Refresh my channels and their health' })
  async sync(@CurrentCustomer() customer: CustomerDocument) {
    const profile = await this.socialService.findCustomerProfile(customer.id);
    if (!profile) {
      return {
        success: true,
        message: 'No channels connected yet',
        data: null,
      };
    }
    return {
      success: true,
      message: 'Channels refreshed',
      data: await this.socialService.syncProfile(profile),
    };
  }

  @Post('channels/:id/test')
  @ApiOperation({
    summary: 'Test my channel',
    description:
      'mode=health is safe. mode=post publishes a REAL post (confirmPublish=true; Instagram needs mediaUrl).',
  })
  async test(
    @CurrentCustomer() customer: CustomerDocument,
    @Param('id') id: string,
    @Body() dto: TestChannelDto,
  ) {
    await this.assertMine(customer, id);
    return this.socialService.testChannel(id, dto, null);
  }

  @Delete('channels/:id')
  @ApiOperation({ summary: 'Disconnect my channel' })
  async disconnect(
    @CurrentCustomer() customer: CustomerDocument,
    @Param('id') id: string,
  ) {
    await this.assertMine(customer, id);
    return this.socialService.disconnectChannel(
      id,
      null,
      'Disconnected by customer',
    );
  }

  // ---------- posts ----------

  @Post('media/presign')
  @ApiOperation({
    summary: 'Presign media upload for a post',
    description:
      'PUT file bytes to uploadUrl, then use publicUrl in POST /posts mediaItems.',
  })
  mediaPresign(@Body() dto: MediaPresignDto) {
    return this.socialService.getMediaPresign(dto);
  }

  @Post('posts')
  @ApiOperation({
    summary: 'Create / schedule a post on my channels',
    description:
      'channelIds must be mine. Use gbp extras for Google Business topicType / CTA / event / offer.',
  })
  async createPost(
    @CurrentCustomer() customer: CustomerDocument,
    @Body() dto: CreateSocialPostDto,
  ) {
    const profile = await this.requireProfile(customer);
    for (const channelId of dto.channelIds) {
      await this.socialService.assertChannelInProfile(channelId, profile._id);
    }
    return this.socialService.createSocialPost(dto, null);
  }

  @Get('posts')
  @ApiOperation({ summary: 'List my posts' })
  @ApiQuery({ name: 'channelId', required: false })
  @ApiQuery({ name: 'status', required: false })
  @ApiQuery({ name: 'page', required: false, type: Number })
  @ApiQuery({ name: 'limit', required: false, type: Number })
  @ApiQuery({ name: 'cursor', required: false })
  @ApiQuery({ name: 'search', required: false })
  @ApiQuery({ name: 'fromDate', required: false })
  @ApiQuery({ name: 'toDate', required: false })
  async listPosts(
    @CurrentCustomer() customer: CustomerDocument,
    @Query('channelId') channelId?: string,
    @Query('status') status?: string,
    @Query('page') page?: number,
    @Query('limit') limit?: number,
    @Query('cursor') cursor?: string,
    @Query('search') search?: string,
    @Query('fromDate') fromDate?: string,
    @Query('toDate') toDate?: string,
  ) {
    const profile = await this.requireProfile(customer);
    return this.socialService.listSocialPosts(
      {
        channelId,
        status,
        page,
        limit,
        cursor,
        search,
        fromDate,
        toDate,
      },
      profile._id,
    );
  }

  @Get('posts/:id')
  @ApiOperation({ summary: 'Get one of my posts' })
  async getPost(
    @CurrentCustomer() customer: CustomerDocument,
    @Param('id') id: string,
  ) {
    const profile = await this.requireProfile(customer);
    return this.socialService.getSocialPost(id, profile._id);
  }

  @Delete('posts/:id')
  @ApiOperation({ summary: 'Delete one of my posts' })
  async deletePost(
    @CurrentCustomer() customer: CustomerDocument,
    @Param('id') id: string,
  ) {
    const profile = await this.requireProfile(customer);
    return this.socialService.deleteSocialPost(id, null, profile._id);
  }

  // ---------- Google Business reviews & analytics ----------

  @Get('channels/:id/reviews')
  @ApiOperation({ summary: 'List Google Business reviews for my channel' })
  @ApiQuery({ name: 'pageSize', required: false, type: Number })
  @ApiQuery({ name: 'pageToken', required: false })
  @ApiQuery({ name: 'locationId', required: false })
  async listReviews(
    @CurrentCustomer() customer: CustomerDocument,
    @Param('id') id: string,
    @Query('pageSize') pageSize?: number,
    @Query('pageToken') pageToken?: string,
    @Query('locationId') locationId?: string,
  ) {
    const profile = await this.requireProfile(customer);
    return this.socialService.listGbpReviews(
      id,
      { pageSize, pageToken, locationId },
      profile._id,
    );
  }

  @Get('channels/:id/reviews/summary')
  @ApiOperation({ summary: 'My Google reviews summary (stars, unanswered)' })
  async reviewsSummary(
    @CurrentCustomer() customer: CustomerDocument,
    @Param('id') id: string,
  ) {
    const profile = await this.requireProfile(customer);
    return this.socialService.getReviewsSummary(id, profile._id);
  }

  @Get('channels/:id/reviews/:reviewId')
  @ApiOperation({ summary: 'Get one Google Business review' })
  @ApiQuery({ name: 'locationId', required: false })
  async getReview(
    @CurrentCustomer() customer: CustomerDocument,
    @Param('id') id: string,
    @Param('reviewId') reviewId: string,
    @Query('locationId') locationId?: string,
  ) {
    const profile = await this.requireProfile(customer);
    return this.socialService.getGbpReview(
      id,
      reviewId,
      { locationId },
      profile._id,
    );
  }

  @Post('channels/:id/reviews/suggest-replies')
  @ApiOperation({ summary: 'Suggested replies from rating/text' })
  async suggestRepliesFree(
    @CurrentCustomer() customer: CustomerDocument,
    @Param('id') id: string,
    @Body() dto: SuggestReviewReplyDto,
  ) {
    const profile = await this.requireProfile(customer);
    return this.socialService.suggestReviewReplies(
      id,
      undefined,
      dto,
      profile._id,
    );
  }

  @Post('channels/:id/reviews/:reviewId/suggest-replies')
  @ApiOperation({ summary: 'Suggested replies for a Google review' })
  async suggestReplies(
    @CurrentCustomer() customer: CustomerDocument,
    @Param('id') id: string,
    @Param('reviewId') reviewId: string,
    @Body() dto: SuggestReviewReplyDto,
  ) {
    const profile = await this.requireProfile(customer);
    return this.socialService.suggestReviewReplies(
      id,
      reviewId,
      dto,
      profile._id,
    );
  }

  @Post('channels/:id/reviews/:reviewId/reply')
  @ApiOperation({ summary: 'Reply to a Google Business review' })
  async replyReview(
    @CurrentCustomer() customer: CustomerDocument,
    @Param('id') id: string,
    @Param('reviewId') reviewId: string,
    @Body() dto: ReplyGbpReviewDto,
  ) {
    const profile = await this.requireProfile(customer);
    return this.socialService.replyGbpReview(
      id,
      reviewId,
      dto,
      null,
      profile._id,
    );
  }

  @Delete('channels/:id/reviews/:reviewId/reply')
  @ApiOperation({ summary: 'Delete my reply on a Google Business review' })
  async deleteReviewReply(
    @CurrentCustomer() customer: CustomerDocument,
    @Param('id') id: string,
    @Param('reviewId') reviewId: string,
  ) {
    const profile = await this.requireProfile(customer);
    return this.socialService.deleteGbpReviewReply(
      id,
      reviewId,
      null,
      profile._id,
    );
  }

  @Get('channels/:id/gbp/performance')
  @ApiOperation({ summary: 'Google Business performance metrics' })
  @ApiQuery({ name: 'fromDate', required: false })
  @ApiQuery({ name: 'toDate', required: false })
  @ApiQuery({ name: 'metrics', required: false })
  async gbpPerformance(
    @CurrentCustomer() customer: CustomerDocument,
    @Param('id') id: string,
    @Query('fromDate') fromDate?: string,
    @Query('toDate') toDate?: string,
    @Query('metrics') metrics?: string,
  ) {
    const profile = await this.requireProfile(customer);
    return this.socialService.getGbpPerformance(
      id,
      { fromDate, toDate, metrics },
      profile._id,
    );
  }

  @Get('channels/:id/gbp/search-keywords')
  @ApiOperation({ summary: 'Google Business search keywords' })
  @ApiQuery({ name: 'startMonth', required: false })
  @ApiQuery({ name: 'endMonth', required: false })
  @ApiQuery({ name: 'pageToken', required: false })
  async gbpKeywords(
    @CurrentCustomer() customer: CustomerDocument,
    @Param('id') id: string,
    @Query('startMonth') startMonth?: string,
    @Query('endMonth') endMonth?: string,
    @Query('pageToken') pageToken?: string,
  ) {
    const profile = await this.requireProfile(customer);
    return this.socialService.getGbpSearchKeywords(
      id,
      { startMonth, endMonth, pageToken },
      profile._id,
    );
  }

  @Get('channels/:id')
  @ApiOperation({ summary: 'Get one of my channels' })
  async getChannel(
    @CurrentCustomer() customer: CustomerDocument,
    @Param('id') id: string,
  ) {
    const channel = await this.assertMine(customer, id);
    return { success: true, data: channel };
  }

  @Get('channels/:id/analytics')
  @ApiOperation({
    summary: 'My channel analytics (Facebook, Instagram, or Google)',
  })
  @ApiQuery({ name: 'fromDate', required: false })
  @ApiQuery({ name: 'toDate', required: false })
  @ApiQuery({ name: 'metrics', required: false })
  async channelAnalytics(
    @CurrentCustomer() customer: CustomerDocument,
    @Param('id') id: string,
    @Query('fromDate') fromDate?: string,
    @Query('toDate') toDate?: string,
    @Query('metrics') metrics?: string,
  ) {
    const profile = await this.requireProfile(customer);
    return this.socialService.getChannelAnalytics(
      id,
      { fromDate, toDate, metrics },
      profile._id,
    );
  }

  @Get('channels/:id/best-times')
  @ApiOperation({ summary: 'Best times to post on my channel' })
  async bestTimes(
    @CurrentCustomer() customer: CustomerDocument,
    @Param('id') id: string,
  ) {
    const profile = await this.requireProfile(customer);
    return this.socialService.getBestTimes(id, profile._id);
  }

  @Get('channels/:id/recommendations')
  @ApiOperation({
    summary: 'Recommendations for my channel (health, reviews, content)',
  })
  async recommendations(
    @CurrentCustomer() customer: CustomerDocument,
    @Param('id') id: string,
  ) {
    const profile = await this.requireProfile(customer);
    return this.socialService.getChannelRecommendations(id, profile._id);
  }

  @Get('analytics/dashboard')
  @ApiOperation({ summary: 'My social analytics dashboard' })
  @ApiQuery({ name: 'fromDate', required: false })
  @ApiQuery({ name: 'toDate', required: false })
  @ApiQuery({ name: 'platform', required: false })
  @ApiQuery({ name: 'recentPosts', required: false, type: Number })
  async analyticsDashboard(
    @CurrentCustomer() customer: CustomerDocument,
    @Query('fromDate') fromDate?: string,
    @Query('toDate') toDate?: string,
    @Query('platform') platform?: string,
    @Query('recentPosts') recentPosts?: number,
  ) {
    const profile = await this.requireProfile(customer);
    return this.socialService.getAnalyticsDashboard(
      { fromDate, toDate, platform, recentPosts },
      profile._id,
    );
  }

  private async requireProfile(customer: CustomerDocument) {
    const profile = await this.socialService.findCustomerProfile(customer.id);
    if (!profile) {
      throw new NotFoundException(
        'No social profile yet — connect a channel first',
      );
    }
    return profile;
  }

  private async assertMine(customer: CustomerDocument, channelId: string) {
    const profile = await this.requireProfile(customer);
    return this.socialService.assertChannelInProfile(channelId, profile._id);
  }
}
