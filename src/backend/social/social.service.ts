import {
  BadRequestException,
  HttpException,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { ConfigService } from '@nestjs/config';
import { Model, Types } from 'mongoose';
import { randomBytes } from 'crypto';
import {
  SocialChannel,
  SocialChannelDocument,
  SocialConnectSession,
  SocialProfile,
  SocialProfileDocument,
} from '../../db/schemas/social.schema';
import { Platform } from '../../db/schemas/platform.schema';
import { Customer } from '../../db/schemas/customer.schema';
import { GlobalService } from '../globalService/global.service';
import { SettingsService } from '../settings/settings.service';
import { NotificationService } from '../notification/notification.service';
import { auditAction } from '../../utils/auditActionEnum';
import { auditType } from '../../utils/auditTypeEnum';
import { Pagination } from '../../utils/pagination';
import {
  MEDIA_REQUIRED_PLATFORMS,
  SLUG_BY_ZERNIO_PLATFORM,
  ZERNIO_PLATFORM_BY_SLUG,
} from '../../utils/platform.constants';
import { ZernioAccountHealth, ZernioClient } from './zernio.client';
import { SocialFlowFactory } from './providers/social-flow.factory';
import {
  CreateSocialPostDto,
  CreateSocialProfileDto,
  MediaPresignDto,
  ReplyGbpReviewDto,
  SuggestReviewReplyDto,
  TestChannelDto,
  UpdateSocialProfileDto,
} from './dto/social.dto';

const CONNECT_SESSION_MINUTES = 30;

export type ChannelFilter = Pagination & {
  profileId?: string;
  platform?: string;
  status?: string;
};

export type SyncSummary = {
  total: number;
  added: number;
  updated: number;
  disconnected: number;
};

type CallbackQuery = {
  session?: string;
  accountId?: string;
  code?: string;
  error?: string;
  error_message?: string;
  error_description?: string;
};

@Injectable()
export class SocialService {
  private readonly logger = new Logger(SocialService.name);

  constructor(
    @InjectModel(SocialProfile.name)
    private readonly profileModel: Model<SocialProfile>,
    @InjectModel(SocialChannel.name)
    private readonly channelModel: Model<SocialChannel>,
    @InjectModel(SocialConnectSession.name)
    private readonly sessionModel: Model<SocialConnectSession>,
    @InjectModel(Platform.name) private readonly platformModel: Model<Platform>,
    @InjectModel(Customer.name) private readonly customerModel: Model<Customer>,
    private readonly zernio: ZernioClient,
    private readonly flowFactory: SocialFlowFactory,
    private readonly settingsService: SettingsService,
    private readonly configService: ConfigService,
    private readonly globalService: GlobalService,
    private readonly notificationService: NotificationService,
  ) {}

  // ================= provider =================

  /** Validates the active flow configuration. */
  async testProvider() {
    const config = await this.settingsService.getSocialProviderConfig();
    const flowMode = await this.flowFactory.getGlobalFlowMode();
    const started = Date.now();
    const [localProfiles, localChannels] = await Promise.all([
      this.profileModel.countDocuments(),
      this.channelModel.countDocuments({ status: { $ne: 'disconnected' } }),
    ]);

    if (flowMode === 'tapgro') {
      const metaOk = !!(config.meta?.appId && config.meta?.appSecret);
      const googleOk = !!(config.google?.clientId && config.google?.clientSecret);
      return {
        success: metaOk || googleOk,
        message: metaOk || googleOk
          ? 'TapGro-own flow is configured'
          : 'TapGro-own flow needs Meta and/or Google app credentials',
        data: {
          flowMode: 'tapgro',
          responseMs: Date.now() - started,
          callbackUrl: this.callbackUrlOrNull(),
          metaConfigured: metaOk,
          googleConfigured: googleOk,
          local: { profiles: localProfiles, channels: localChannels },
        },
      };
    }

    const [{ profiles }, accounts] = await Promise.all([
      this.zernio.listProfiles(),
      this.zernio.listAccounts(),
    ]);
    return {
      success: true,
      message: 'Zernio API key is valid',
      data: {
        flowMode: 'zernio',
        provider: 'zernio',
        apiBaseUrl: config.apiBaseUrl || 'default',
        responseMs: Date.now() - started,
        webhookSecretSet: !!config.webhookSecret,
        callbackUrl: this.callbackUrlOrNull(),
        webhookUrl: this.webhookUrlOrNull(),
        zernio: { profiles: profiles?.length ?? 0, accounts: accounts.length },
        local: { profiles: localProfiles, channels: localChannels },
      },
    };
  }

  // ================= profiles =================

  async createProfile(
    dto: CreateSocialProfileDto,
    user_id: string | null,
    customerId?: string,
  ) {
    await this.assertProfileNameFree(dto.name);
    const linkedCustomerId = customerId || dto.customerId;
    if (linkedCustomerId) {
      await this.assertCustomerExists(linkedCustomerId);
      await this.assertCustomerProfileFree(linkedCustomerId);
    }
    const id = new Types.ObjectId();
    const timezone = this.normalizeTimezone(dto.timezone);
    const flowMode = await this.flowFactory.getGlobalFlowMode();

    let providerProfileId: string;
    let provider: string;
    if (flowMode === 'tapgro') {
      provider = 'tapgro';
      providerProfileId = `tapgro_${id.toString()}`;
    } else {
      provider = 'zernio';
      const zernio = await this.zernio.createProfile({
        name: dto.name,
        description: dto.description,
        color: dto.color,
        timezone: timezone || undefined,
        externalId: id.toString(),
      });
      providerProfileId = zernio.profile._id;
    }

    const profile = await this.profileModel.create({
      _id: id,
      name: dto.name,
      description: dto.description || '',
      color: dto.color || '',
      timezone: timezone || '',
      externalRef:
        dto.externalRef ||
        (linkedCustomerId ? `customer:${linkedCustomerId}` : ''),
      provider,
      providerProfileId,
      ...(linkedCustomerId ? { customer: linkedCustomerId } : {}),
    });
    await this.audit(
      user_id,
      auditAction.CREATE,
      `Social profile created: ${profile.name}`,
      profile,
    );
    return { success: true, message: 'Social profile created', data: profile };
  }

  /** The customer's own profile, created in Zernio on first use. */
  async getOrCreateCustomerProfile(customer: {
    id: string;
    name?: string;
    businessName?: string;
    mobile: string;
  }) {
    const existing = await this.profileModel.findOne({ customer: customer.id });
    if (existing) return existing;
    const label = customer.businessName || customer.name || 'Customer';
    const { data } = await this.createProfile(
      {
        name: `${label} · ${customer.mobile}`,
        description: 'Customer app profile',
        externalRef: `customer:${customer.id}`,
      },
      null,
      customer.id,
    );
    return data;
  }

  async findCustomerProfile(customerId: string) {
    return this.profileModel.findOne({ customer: customerId });
  }

  async findProfileChannels(
    profileId: Types.ObjectId,
    includeDisconnected = false,
  ) {
    const query: Record<string, unknown> = { profile: profileId };
    if (!includeDisconnected) query.status = { $ne: 'disconnected' };
    return this.channelModel
      .find(query)
      .select(
        '-providerAccountId -accessTokenEnc -refreshTokenEnc',
      )
      .sort({ platform: 1, createdAt: 1 });
  }

  /** 404 unless the channel belongs to the given profile. */
  async assertChannelInProfile(channelId: string, profileId: Types.ObjectId) {
    const channel = await this.findChannelOrFail(channelId);
    if (!channel.profile.equals(profileId)) {
      throw new NotFoundException('Channel not found');
    }
    return channel;
  }

  async updateProfile(
    id: string,
    dto: UpdateSocialProfileDto,
    user_id: string,
  ) {
    const profile = await this.findProfileOrFail(id);
    if (dto.name && dto.name !== profile.name) {
      await this.assertProfileNameFree(dto.name, id);
    }
    const timezone =
      dto.timezone !== undefined
        ? this.normalizeTimezone(dto.timezone)
        : undefined;
    if (
      profile.provider === 'zernio' &&
      (dto.name !== undefined ||
        dto.description !== undefined ||
        dto.color !== undefined ||
        dto.timezone !== undefined)
    ) {
      await this.zernio.updateProfile(profile.providerProfileId, {
        name: dto.name,
        description: dto.description,
        color: dto.color,
        timezone: timezone || undefined,
      });
    }
    const { customerId, timezone: _tz, ...rest } = dto;
    profile.set(rest);
    if (dto.timezone !== undefined) {
      profile.timezone = timezone || '';
    }
    if (customerId !== undefined) {
      if (customerId === null || customerId === '') {
        profile.customer = undefined;
        profile.markModified('customer');
      } else {
        await this.assertCustomerExists(customerId);
        await this.assertCustomerProfileFree(customerId, id);
        profile.customer = new Types.ObjectId(customerId);
        if (!profile.externalRef) {
          profile.externalRef = `customer:${customerId}`;
        }
      }
    }
    await profile.save();
    await this.audit(
      user_id,
      auditAction.UPDATE,
      `Social profile updated: ${profile.name}`,
      profile,
    );
    return { success: true, message: 'Social profile updated', data: profile };
  }

  /**
   * Manager panel: ensure the customer has a Zernio profile (create if missing).
   */
  async ensureCustomerProfile(customerId: string, adminId: string) {
    const customer = await this.assertCustomerExists(customerId);
    const existing = await this.profileModel.findOne({ customer: customerId });
    if (existing) {
      return {
        success: true,
        message: 'Customer already has a social profile',
        data: existing,
        created: false,
      };
    }
    const label = customer.businessName || customer.name || 'Customer';
    const created = await this.createProfile(
      {
        name: `${label} · ${customer.mobile}`,
        description: 'Created by manager panel',
        externalRef: `customer:${customer.id}`,
        customerId: customer.id,
      },
      adminId,
      customer.id,
    );
    return { ...created, created: true };
  }

  /**
   * Manager panel: open OAuth for a customer (creates profile if needed).
   * Returns authUrl — browser returns to panelRedirectUrl.
   */
  async startConnectForCustomer(
    customerId: string,
    platform: string,
    adminId: string,
  ) {
    const ensured = await this.ensureCustomerProfile(customerId, adminId);
    const profile = ensured.data;
    // Do not set session.customer — manager OAuth must return to panelRedirectUrl.
    return this.startConnect(profile.id, platform, { userId: adminId });
  }

  async deleteProfile(id: string, user_id: string) {
    const profile = await this.findProfileOrFail(id);
    const live = await this.channelModel.countDocuments({
      profile: profile._id,
      status: { $ne: 'disconnected' },
    });
    if (live) {
      throw new BadRequestException(
        `Disconnect the ${live} connected channel(s) first`,
      );
    }
    try {
      if (profile.provider === 'zernio') {
        await this.zernio.deleteProfile(profile.providerProfileId);
      }
    } catch (error) {
      if ((error as { status?: number }).status !== 404) throw error;
    }
    await this.channelModel.deleteMany({ profile: profile._id });
    await profile.deleteOne();
    await this.audit(
      user_id,
      auditAction.DELETE,
      `Social profile deleted: ${profile.name}`,
      profile,
    );
    return { success: true, message: 'Social profile deleted' };
  }

  async findProfiles(
    filter: Pagination & { isActive?: boolean; customerId?: string },
  ) {
    const query: Record<string, unknown> = {};
    if (filter.isActive !== undefined) query.isActive = filter.isActive;
    if (filter.customerId) {
      if (!Types.ObjectId.isValid(filter.customerId)) {
        throw new BadRequestException('Invalid customerId');
      }
      query.customer = filter.customerId;
    }
    if (filter.search) {
      query.$or = [
        { name: { $regex: filter.search, $options: 'i' } },
        { externalRef: { $regex: filter.search, $options: 'i' } },
      ];
    }
    const result = await this.globalService.paginate<SocialProfileDocument>({
      model: this.profileModel,
      query,
      pagination: filter,
    });

    const ids = result.data.map((p) => p._id);
    const counts = await this.channelModel.aggregate<{
      _id: { profile: Types.ObjectId; status: string };
      count: number;
    }>([
      { $match: { profile: { $in: ids } } },
      {
        $group: {
          _id: { profile: '$profile', status: '$status' },
          count: { $sum: 1 },
        },
      },
    ]);
    const data = result.data.map((p) => {
      const byStatus: Record<string, number> = {};
      for (const c of counts) {
        if (c._id.profile.equals(p._id)) byStatus[c._id.status] = c.count;
      }
      return { ...p.toJSON(), channels: byStatus };
    });
    return { ...result, data };
  }

  async getProfile(id: string) {
    const profile = await this.findProfileOrFail(id);
    const channels = await this.channelModel
      .find({ profile: profile._id })
      .sort({ status: 1, platform: 1 });
    return { ...profile.toJSON(), channelList: channels };
  }

  // ================= sync & health =================

  /** Pull accounts + health from the active flow and upsert channel rows. */
  async syncProfile(
    profileOrId: SocialProfileDocument | string,
  ): Promise<SyncSummary> {
    const profile =
      typeof profileOrId === 'string'
        ? await this.findProfileOrFail(profileOrId)
        : profileOrId;

    if (profile.provider === 'tapgro') {
      return this.syncTapgroProfile(profile);
    }

    const accounts = await this.zernio.listAccounts(profile.providerProfileId);
    let health: ZernioAccountHealth[] = [];
    try {
      health = await this.zernio.accountsHealth(profile.providerProfileId);
    } catch (error) {
      this.logger.warn(
        `Health fetch failed for ${profile.name}: ${String(error)}`,
      );
    }
    const healthById = new Map(health.map((h) => [h.accountId, h]));

    const summary: SyncSummary = {
      total: accounts.length,
      added: 0,
      updated: 0,
      disconnected: 0,
    };
    const seen: string[] = [];
    const now = new Date();

    for (const account of accounts) {
      seen.push(account._id);
      const h = healthById.get(account._id);
      const existing = await this.channelModel.findOne({
        providerAccountId: account._id,
      });
      const update = {
        profile: profile._id,
        platform: SLUG_BY_ZERNIO_PLATFORM[account.platform] || account.platform,
        providerPlatform: account.platform,
        username: account.username || '',
        displayName: account.displayName || '',
        avatarUrl: account.profilePicture || '',
        flowMode: 'zernio',
        ...this.healthFields(h, account.isActive !== false),
        ...(h ? { lastHealthAt: now } : {}),
      };
      if (existing) {
        if (existing.status === 'disconnected') {
          Object.assign(update, {
            connectedAt: now,
            disconnectedAt: null,
            disconnectReason: '',
          });
        }
        existing.set(update);
        await existing.save();
        summary.updated++;
      } else {
        await this.channelModel.create({
          ...update,
          providerAccountId: account._id,
          connectedAt: now,
        });
        summary.added++;
      }
    }

    const gone = await this.channelModel.updateMany(
      {
        profile: profile._id,
        flowMode: { $ne: 'tapgro' },
        providerAccountId: { $nin: seen },
        status: { $ne: 'disconnected' },
      },
      {
        status: 'disconnected',
        canPost: false,
        disconnectedAt: now,
        disconnectReason: 'Not found in Zernio during sync',
      },
    );
    summary.disconnected = gone.modifiedCount;

    profile.lastSyncedAt = now;
    await profile.save();
    return summary;
  }

  private async syncTapgroProfile(
    profile: SocialProfileDocument,
  ): Promise<SyncSummary> {
    const channels = await this.channelModel
      .find({
        profile: profile._id,
        flowMode: 'tapgro',
        status: { $ne: 'disconnected' },
      })
      .select('+accessTokenEnc +refreshTokenEnc');
    const summary: SyncSummary = {
      total: channels.length,
      added: 0,
      updated: 0,
      disconnected: 0,
    };
    const now = new Date();
    const tapgro = this.flowFactory.getTapgro();
    for (const channel of channels) {
      try {
        const health = await tapgro.channelHealth(channel);
        channel.set({
          ...this.healthFields(
            {
              accountId: health.accountId,
              platform: channel.platform,
              status: health.status,
              canPost: health.canPost,
              canFetchAnalytics: health.canFetchAnalytics,
              needsReconnect: health.needsReconnect,
              issues: health.issues,
            },
            true,
          ),
          lastHealthAt: now,
        });
        await channel.save();
        summary.updated++;
      } catch (error) {
        channel.set({
          status: 'needs_reconnect',
          canPost: false,
          issues: [
            error instanceof Error ? error.message : 'Health check failed',
          ],
          lastHealthAt: now,
        });
        await channel.save();
        summary.updated++;
      }
    }
    profile.lastSyncedAt = now;
    await profile.save();
    return summary;
  }

  async syncAll() {
    const profiles = await this.profileModel.find({ isActive: true });
    const results: Array<{
      profileId: string;
      name: string;
      ok: boolean;
      summary?: SyncSummary;
      error?: string;
    }> = [];
    for (const profile of profiles) {
      try {
        results.push({
          profileId: profile.id,
          name: profile.name,
          ok: true,
          summary: await this.syncProfile(profile),
        });
      } catch (error) {
        results.push({
          profileId: profile.id,
          name: profile.name,
          ok: false,
          error: error instanceof Error ? error.message : String(error),
        });
      }
    }
    return {
      success: results.every((r) => r.ok),
      message: `Synced ${results.filter((r) => r.ok).length}/${results.length} profile(s)`,
      data: results,
    };
  }

  // ================= connect flow =================

  async startConnect(
    profileId: string,
    platformSlug: string,
    actor: { userId?: string; customerId?: string },
  ) {
    const profile = await this.findProfileOrFail(profileId);
    if (!profile.isActive) {
      throw new BadRequestException('Profile is inactive');
    }
    const slug = platformSlug.toLowerCase().trim();
    const platform = await this.platformModel.findOne({
      slug,
      isDeleted: false,
    });
    if (!platform || !platform.isActive) {
      throw new BadRequestException(
        `Platform "${slug}" is not enabled. Activate it under Platforms first.`,
      );
    }

    const flowMode = await this.flowFactory.getGlobalFlowMode();
    const state = randomBytes(24).toString('hex');
    const redirectUrl = `${this.requireCallbackUrl()}?session=${state}`;
    const config = await this.settingsService.getSocialProviderConfig();

    const session = await this.sessionModel.create({
      state,
      profile: profile._id,
      platform: slug,
      createdBy: actor.userId || null,
      customer: actor.customerId || null,
      expiresAt: new Date(Date.now() + CONNECT_SESSION_MINUTES * 60000),
    });

    if (flowMode === 'tapgro') {
      if (profile.provider !== 'tapgro') {
        throw new BadRequestException(
          'This profile was created under Zernio. Create a new profile while flowMode=tapgro, or switch flowMode back to zernio.',
        );
      }
      // Meta/Google OAuth redirect_uri must not include ?session=; state carries it.
      const oauthRedirect = this.requireCallbackUrl();
      const authUrl = await this.flowFactory
        .getTapgro()
        .getConnectAuthUrl(slug, oauthRedirect, state);
      return this.connectResponse(state, authUrl, session.expiresAt);
    }

    const providerPlatform = ZERNIO_PLATFORM_BY_SLUG[slug];
    if (!providerPlatform) {
      throw new BadRequestException(
        `Platform "${slug}" is not supported by Zernio`,
      );
    }

    if (slug === 'meta_ads') {
      const res = await this.zernio.getMetaAdsConnectUrl({
        profileId: profile.providerProfileId,
        redirect_url: redirectUrl,
      });
      if (res.alreadyConnected) {
        await this.syncProfile(profile);
        const channel = await this.channelModel.findOne({
          providerAccountId: res.accountId,
        });
        session.status = 'connected';
        session.message =
          'Meta Ads was already connected through the Facebook account';
        session.channel = channel?._id ?? null;
        await session.save();
        return {
          success: true,
          message: session.message,
          data: { alreadyConnected: true, session: state, channel },
        };
      }
      return this.connectResponse(state, res.authUrl!, session.expiresAt);
    }

    const res = await this.zernio.getConnectUrl(providerPlatform, {
      profileId: profile.providerProfileId,
      redirect_url: redirectUrl,
      brandName: config.brandName || undefined,
      logoUrl: config.logoUrl || undefined,
    });
    return this.connectResponse(state, res.authUrl, session.expiresAt);
  }

  /**
   * Browser lands here after OAuth.
   * Zernio: sync accounts from Zernio.
   * TapGro-own: exchange `code` with Meta/Google and upsert channel tokens.
   */
  async completeConnect(query: CallbackQuery) {
    const session = query.session
      ? await this.sessionModel.findOne({ state: query.session })
      : null;
    if (!session) {
      return this.callbackResult(
        null,
        'error',
        'Connect link is invalid or expired',
      );
    }
    if (session.status !== 'pending') {
      return this.callbackResult(
        session,
        session.status === 'connected' ? 'success' : 'error',
        session.message,
      );
    }
    if (session.expiresAt.getTime() < Date.now()) {
      session.status = 'failed';
      session.message = 'Connect link expired. Start again.';
      await session.save();
      return this.callbackResult(session, 'error', session.message);
    }

    if (query.error) {
      session.status = 'failed';
      session.message =
        query.error_message ||
        query.error_description ||
        this.describeConnectError(query.error);
      await session.save();
      return this.callbackResult(session, 'error', session.message);
    }

    const profile = await this.findProfileOrFail(session.profile.toString());

    if (profile.provider === 'tapgro' || query.code) {
      if (!query.code) {
        session.status = 'failed';
        session.message = 'OAuth code missing from Meta/Google callback';
        await session.save();
        return this.callbackResult(session, 'error', session.message);
      }
      try {
        const redirectUri = this.requireCallbackUrl();
        const accounts = await this.flowFactory.getTapgro().completeOAuth({
          platform: session.platform,
          code: query.code,
          redirectUri,
        });
        const saved = await this.flowFactory
          .getTapgro()
          .applyConnectedAccounts(profile._id, accounts);
        const channel = saved[0];
        session.status = 'connected';
        session.channel = channel._id;
        session.message = `${channel.displayName || channel.username || channel.platform} connected`;
        await session.save();
        profile.lastSyncedAt = new Date();
        await profile.save();
        if (session.createdBy) {
          await this.globalService.createAuditTrail(
            {
              updatedBy: session.createdBy.toString(),
              action: auditAction.CREATE,
              description: `Channel connected (TapGro): ${channel.platform}`,
              auditType: auditType.SOCIAL_LOG,
            },
            channel,
          );
        }
        return this.callbackResult(
          session,
          'success',
          session.message,
          channel.id,
        );
      } catch (error) {
        session.status = 'failed';
        session.message =
          error instanceof Error ? error.message : String(error);
        await session.save();
        return this.callbackResult(session, 'error', session.message);
      }
    }

    try {
      await this.syncProfile(session.profile.toString());
    } catch (error) {
      session.status = 'failed';
      session.message = `Connected on the platform, but sync failed: ${error instanceof Error ? error.message : String(error)}`;
      await session.save();
      return this.callbackResult(session, 'error', session.message);
    }

    const channel = query.accountId
      ? await this.channelModel.findOne({
          providerAccountId: query.accountId,
          profile: session.profile,
        })
      : await this.channelModel
          .findOne({ profile: session.profile, platform: session.platform })
          .sort({ updatedAt: -1 });

    if (!channel) {
      session.status = 'failed';
      session.message =
        'The account was not found after connecting. Try again.';
      await session.save();
      return this.callbackResult(session, 'error', session.message);
    }

    session.status = 'connected';
    session.channel = channel._id;
    session.message = `${channel.displayName || channel.username || channel.platform} connected`;
    await session.save();
    if (session.createdBy) {
      await this.globalService.createAuditTrail(
        {
          updatedBy: session.createdBy.toString(),
          action: auditAction.CREATE,
          description: `Channel connected: ${channel.platform} (${channel.username || channel.displayName})`,
          auditType: auditType.SOCIAL_LOG,
        },
        channel,
      );
    }
    return this.callbackResult(session, 'success', session.message, channel.id);
  }

  async getConnectSession(state: string) {
    const session = await this.sessionModel
      .findOne({ state })
      .populate('channel');
    if (!session) {
      throw new NotFoundException('Connect session not found');
    }
    return session;
  }

  // ================= channels =================

  async findChannels(filter: ChannelFilter) {
    const query: Record<string, unknown> = {};
    if (filter.profileId) {
      if (!Types.ObjectId.isValid(filter.profileId)) {
        throw new BadRequestException('Invalid profileId');
      }
      query.profile = filter.profileId;
    }
    if (filter.platform) query.platform = filter.platform;
    if (filter.status) query.status = filter.status;
    if (filter.search) {
      query.$or = [
        { username: { $regex: filter.search, $options: 'i' } },
        { displayName: { $regex: filter.search, $options: 'i' } },
      ];
    }
    return this.globalService.paginate<SocialChannel>({
      model: this.channelModel,
      query,
      pagination: filter,
      populate: 'profile',
    });
  }

  async getChannel(id: string) {
    const channel = Types.ObjectId.isValid(id)
      ? await this.channelModel.findById(id).populate('profile')
      : null;
    if (!channel) {
      throw new NotFoundException('Channel not found');
    }
    return channel;
  }

  async testChannel(id: string, dto: TestChannelDto, user_id: string | null) {
    const channel = await this.findChannelOrFail(id);
    const profile = await this.findProfileOrFail(channel.profile.toString());
    const channelFlow = this.flowFactory.resolveChannelFlowMode(channel);

    if (dto.mode === 'health') {
      if (channelFlow === 'tapgro') {
        const withTokens = await this.flowFactory
          .getTapgro()
          .findChannelWithTokens(id);
        const h = await this.flowFactory.getTapgro().channelHealth(withTokens);
        channel.set({
          ...this.healthFields(
            {
              accountId: h.accountId,
              platform: channel.platform,
              status: h.status,
              canPost: h.canPost,
              canFetchAnalytics: h.canFetchAnalytics,
              needsReconnect: h.needsReconnect,
              issues: h.issues,
            },
            true,
          ),
          lastHealthAt: new Date(),
        });
        const ok = h.status === 'healthy';
        return this.saveTest(channel, {
          mode: 'health',
          success: ok,
          message: ok
            ? 'Channel is healthy and can post'
            : (h.issues || []).join('; ') || `Health status: ${h.status}`,
        });
      }

      const health = await this.zernio.accountsHealth(
        profile.providerProfileId,
      );
      const h = health.find((a) => a.accountId === channel.providerAccountId);
      if (!h) {
        await this.syncProfile(profile);
        const refreshed = await this.findChannelOrFail(id);
        return this.saveTest(refreshed, {
          mode: 'health',
          success: false,
          message:
            'Account not found in Zernio — it was removed or disconnected',
        });
      }
      channel.set({ ...this.healthFields(h, true), lastHealthAt: new Date() });
      const ok = h.status === 'healthy';
      return this.saveTest(channel, {
        mode: 'health',
        success: ok,
        message: ok
          ? 'Channel is healthy and can post'
          : (h.issues || []).join('; ') || `Health status: ${h.status}`,
      });
    }

    // mode === 'post'
    if (channel.status === 'disconnected') {
      throw new BadRequestException(
        'Channel is disconnected. Reconnect it first.',
      );
    }
    if (channel.platform === 'meta_ads') {
      throw new BadRequestException(
        'Meta Ads accounts cannot receive posts. Use mode=health.',
      );
    }
    const mediaRule = MEDIA_REQUIRED_PLATFORMS[channel.platform];
    if (mediaRule && !dto.mediaUrl) {
      throw new BadRequestException(
        `${channel.platform} needs ${mediaRule === 'video' ? 'a video' : 'an image or video'} — send mediaUrl`,
      );
    }
    if (mediaRule === 'video' && dto.mediaType !== 'video') {
      throw new BadRequestException(
        `${channel.platform} needs mediaType=video`,
      );
    }

    if (channelFlow === 'tapgro') {
      const withTokens = await this.flowFactory
        .getTapgro()
        .findChannelWithTokens(id);
      const post = await this.flowFactory.getTapgro().createPost({
        profileId: profile._id,
        channels: [withTokens],
        content: dto.content,
        mediaItems: dto.mediaUrl
          ? [{ type: dto.mediaType || 'image', url: dto.mediaUrl }]
          : undefined,
        publishNow: true,
      });
      const result = post.platforms?.[0];
      const ok = result?.status === 'published';
      await this.audit(
        user_id,
        auditAction.CREATE,
        `Test post on ${channel.platform} (${channel.username})`,
        { channel: channel.id, postId: post._id, status: post.status },
      );
      return this.saveTest(channel, {
        mode: 'post',
        success: ok,
        message: ok
          ? 'Test post published'
          : result?.errorMessage ||
            `Post status: ${result?.status || post.status}`,
        postId: post._id,
        postUrl: result?.platformPostUrl || '',
      });
    }

    const { post } = await this.zernio.createPost({
      content: dto.content,
      publishNow: true,
      profileId: profile.providerProfileId,
      platforms: [
        {
          platform: channel.providerPlatform,
          accountId: channel.providerAccountId,
        },
      ],
      ...(dto.mediaUrl
        ? {
            mediaItems: [{ type: dto.mediaType || 'image', url: dto.mediaUrl }],
          }
        : {}),
    });
    const result = post.platforms?.[0];
    const ok = result?.status === 'published';
    await this.audit(
      user_id,
      auditAction.CREATE,
      `Test post on ${channel.platform} (${channel.username})`,
      {
        channel: channel.id,
        postId: post._id,
        status: post.status,
      },
    );
    return this.saveTest(channel, {
      mode: 'post',
      success: ok,
      message: ok
        ? 'Test post published'
        : result?.errorMessage ||
          `Post status: ${result?.status || post.status}`,
      postId: post._id,
      postUrl: result?.platformPostUrl || '',
    });
  }

  // ---------- posts ----------

  async createSocialPost(dto: CreateSocialPostDto, user_id: string | null) {
    const channels = await this.loadPostChannels(dto.channelIds);
    const profile = await this.findProfileOrFail(channels[0].profile.toString());

    const publishNow = dto.isDraft
      ? false
      : dto.publishNow !== undefined
        ? dto.publishNow
        : !dto.scheduledFor;

    if (!dto.isDraft && !publishNow && !dto.scheduledFor) {
      throw new BadRequestException(
        'Send publishNow=true or scheduledFor (ISO), or isDraft=true',
      );
    }
    if (!dto.content && !(dto.mediaItems && dto.mediaItems.length)) {
      throw new BadRequestException('content or mediaItems is required');
    }

    for (const channel of channels) {
      if (channel.status === 'disconnected') {
        throw new BadRequestException(
          `Channel ${channel.id} is disconnected — reconnect first`,
        );
      }
      if (channel.platform === 'meta_ads') {
        throw new BadRequestException(
          'Meta Ads channels cannot receive organic posts',
        );
      }
      const mediaRule = MEDIA_REQUIRED_PLATFORMS[channel.platform];
      if (mediaRule && !(dto.mediaItems && dto.mediaItems.length)) {
        throw new BadRequestException(
          `${channel.platform} needs mediaItems (image or video URL)`,
        );
      }
      if (
        mediaRule === 'video' &&
        dto.mediaItems?.some((m) => m.type !== 'video')
      ) {
        throw new BadRequestException(
          `${channel.platform} needs mediaItems with type=video`,
        );
      }
    }

    const flows = new Set(
      channels.map((c) => this.flowFactory.resolveChannelFlowMode(c)),
    );
    if (flows.size > 1) {
      throw new BadRequestException(
        'Cannot mix Zernio and TapGro-own channels in one post',
      );
    }
    const useTapgro = flows.has('tapgro');

    const gbpData = dto.gbp
      ? {
          ...(dto.gbp.topicType ? { topicType: dto.gbp.topicType } : {}),
          ...(dto.gbp.callToAction
            ? { callToAction: dto.gbp.callToAction }
            : {}),
          ...(dto.gbp.event ? { event: dto.gbp.event } : {}),
          ...(dto.gbp.offer ? { offer: dto.gbp.offer } : {}),
          ...(dto.gbp.languageCode
            ? { languageCode: dto.gbp.languageCode }
            : {}),
        }
      : undefined;

    if (useTapgro) {
      const withTokens = await Promise.all(
        channels.map((c) =>
          this.flowFactory.getTapgro().findChannelWithTokens(c.id),
        ),
      );
      const post = await this.flowFactory.getTapgro().createPost({
        profileId: profile._id,
        channels: withTokens,
        content: dto.content,
        title: dto.title,
        mediaItems: dto.mediaItems,
        publishNow,
        scheduledFor: dto.scheduledFor,
        isDraft: dto.isDraft,
        gbp: gbpData,
      });
      await this.audit(
        user_id,
        auditAction.CREATE,
        `Social post created via TapGro (${dto.isDraft ? 'draft' : publishNow ? 'now' : 'scheduled'})`,
        { postId: post._id, channelIds: channels.map((c) => c.id) },
      );
      return {
        success: true,
        message: dto.isDraft
          ? 'Draft saved'
          : publishNow
            ? 'Post published'
            : 'Post scheduled',
        data: post,
      };
    }

    const platforms = channels.map((channel) => ({
      platform: channel.providerPlatform,
      accountId: channel.providerAccountId,
      ...(channel.platform === 'google_business' && gbpData
        ? { platformSpecificData: gbpData }
        : {}),
    }));

    const body: Record<string, unknown> = {
      profileId: profile.providerProfileId,
      platforms,
      ...(dto.content !== undefined ? { content: dto.content } : {}),
      ...(dto.title !== undefined ? { title: dto.title } : {}),
      ...(dto.mediaItems?.length
        ? {
            mediaItems: dto.mediaItems.map((m) => ({
              type: m.type,
              url: m.url,
            })),
          }
        : {}),
      ...(dto.isDraft ? { isDraft: true } : {}),
      ...(publishNow ? { publishNow: true } : {}),
      ...(!publishNow && dto.scheduledFor
        ? { scheduledFor: dto.scheduledFor }
        : {}),
      ...(profile.timezone ? { timezone: profile.timezone } : {}),
    };

    const result = await this.zernio.createPost(body);
    await this.audit(
      user_id,
      auditAction.CREATE,
      `Social post created (${dto.isDraft ? 'draft' : publishNow ? 'now' : 'scheduled'})`,
      {
        postId: result.post?._id,
        channelIds: channels.map((c) => c.id),
        status: result.post?.status,
      },
    );
    return {
      success: true,
      message: dto.isDraft
        ? 'Draft saved'
        : publishNow
          ? 'Post published'
          : 'Post scheduled',
      data: result.post,
    };
  }

  async listSocialPosts(
    filter: {
      profileId?: string;
      channelId?: string;
      status?: string;
      page?: number;
      limit?: number;
      cursor?: string;
      search?: string;
      fromDate?: string;
      toDate?: string;
    },
    scopeProfileId?: Types.ObjectId,
  ) {
    let profile: SocialProfileDocument | null = null;
    if (scopeProfileId) {
      profile = await this.findProfileOrFail(scopeProfileId.toString());
    } else if (filter.profileId) {
      profile = await this.findProfileOrFail(filter.profileId);
    }

    let accountId: string | undefined;
    if (filter.channelId) {
      const channel = await this.findChannelOrFail(filter.channelId);
      if (scopeProfileId && !channel.profile.equals(scopeProfileId)) {
        throw new NotFoundException('Channel not found');
      }
      if (profile && !channel.profile.equals(profile._id)) {
        throw new BadRequestException(
          'channelId does not belong to the given profileId',
        );
      }
      if (!profile) {
        profile = await this.findProfileOrFail(channel.profile.toString());
      }
      accountId = channel.providerAccountId;
    }

    if (!profile) {
      throw new BadRequestException('profileId or channelId is required');
    }

    if (profile.provider === 'tapgro') {
      const result = await this.flowFactory.getTapgro().listPosts({
        profileId: profile._id,
        channelId: filter.channelId,
        status: filter.status,
        page: filter.page,
        limit: filter.limit,
        search: filter.search,
      });
      return {
        success: true,
        data: result.posts,
        pagination: result.pagination,
      };
    }

    const result = await this.zernio.listPosts({
      profileId: profile.providerProfileId,
      ...(accountId ? { accountId } : {}),
      ...(filter.status ? { status: filter.status } : {}),
      ...(filter.page ? { page: Number(filter.page) } : {}),
      ...(filter.limit ? { limit: Number(filter.limit) } : {}),
      ...(filter.cursor ? { cursor: filter.cursor } : {}),
      ...(filter.search ? { search: filter.search } : {}),
      ...(filter.fromDate ? { fromDate: filter.fromDate } : {}),
      ...(filter.toDate ? { toDate: filter.toDate } : {}),
    });

    return {
      success: true,
      data: result.posts || [],
      pagination: result.pagination || null,
    };
  }

  async getSocialPost(postId: string, scopeProfileId?: Types.ObjectId) {
    if (Types.ObjectId.isValid(postId)) {
      try {
        const local = await this.flowFactory
          .getTapgro()
          .getPost(postId, scopeProfileId);
        return { success: true, data: local };
      } catch {
        // fall through to Zernio
      }
    }
    const result = await this.zernio.getPost(postId);
    await this.assertPostInScope(result.post, scopeProfileId);
    return { success: true, data: result.post };
  }

  async deleteSocialPost(postId: string, user_id: string | null, scopeProfileId?: Types.ObjectId) {
    if (Types.ObjectId.isValid(postId)) {
      try {
        const result = await this.flowFactory
          .getTapgro()
          .deletePost(postId, scopeProfileId);
        await this.audit(user_id, auditAction.DELETE, `Social post deleted`, {
          postId,
        });
        return { success: true, message: 'Post deleted', data: result };
      } catch {
        // fall through to Zernio
      }
    }
    const existing = await this.zernio.getPost(postId);
    await this.assertPostInScope(existing.post, scopeProfileId);
    const result = await this.zernio.deletePost(postId);
    await this.audit(user_id, auditAction.DELETE, `Social post deleted`, {
      postId,
    });
    return { success: true, message: 'Post deleted', data: result };
  }

  async getMediaPresign(dto: MediaPresignDto) {
    const flowMode = await this.flowFactory.getGlobalFlowMode();
    if (flowMode === 'tapgro') {
      throw new BadRequestException(
        'Media presign via Zernio is not available in TapGro-own mode. Upload with POST /api/backend/v1/upload (or customer upload) and pass the public HTTPS URL in mediaItems.',
      );
    }
    const data = await this.zernio.getMediaPresignedUrl({
      filename: dto.filename,
      contentType: dto.contentType,
      size: dto.size,
    });
    return {
      success: true,
      message:
        'PUT the file bytes to uploadUrl, then use publicUrl in mediaItems',
      data,
    };
  }

  // ---------- Google Business reviews & analytics ----------

  async listGbpReviews(
    channelId: string,
    query: { pageSize?: number; pageToken?: string; locationId?: string },
    scopeProfileId?: Types.ObjectId,
  ) {
    const channel = await this.requireGbpChannel(channelId, scopeProfileId);
    if (this.flowFactory.resolveChannelFlowMode(channel) === 'tapgro') {
      const withTokens = await this.flowFactory
        .getTapgro()
        .findChannelWithTokens(channelId);
      const data = await this.flowFactory.getTapgro().listReviews(withTokens, {
        pageSize: query.pageSize ? Number(query.pageSize) : undefined,
        pageToken: query.pageToken,
      });
      return { success: true, data };
    }
    const data = await this.zernio.getGoogleBusinessReviews(
      channel.providerAccountId,
      {
        pageSize: query.pageSize ? Number(query.pageSize) : undefined,
        pageToken: query.pageToken,
        locationId: query.locationId,
      },
    );
    return { success: true, data };
  }

  async getGbpReview(
    channelId: string,
    reviewId: string,
    query: { locationId?: string },
    scopeProfileId?: Types.ObjectId,
  ) {
    const channel = await this.requireGbpChannel(channelId, scopeProfileId);
    if (this.flowFactory.resolveChannelFlowMode(channel) === 'tapgro') {
      const withTokens = await this.flowFactory
        .getTapgro()
        .findChannelWithTokens(channelId);
      const data = await this.flowFactory
        .getTapgro()
        .getReview(withTokens, reviewId);
      return { success: true, data };
    }
    const data = await this.zernio.getGoogleBusinessReview(
      channel.providerAccountId,
      reviewId,
      query,
    );
    return { success: true, data };
  }

  async replyGbpReview(
    channelId: string,
    reviewId: string,
    dto: ReplyGbpReviewDto,
    user_id: string | null,
    scopeProfileId?: Types.ObjectId,
  ) {
    const channel = await this.requireGbpChannel(channelId, scopeProfileId);
    let data: unknown;
    if (this.flowFactory.resolveChannelFlowMode(channel) === 'tapgro') {
      const withTokens = await this.flowFactory
        .getTapgro()
        .findChannelWithTokens(channelId);
      data = await this.flowFactory
        .getTapgro()
        .replyReview(withTokens, reviewId, dto.comment);
    } else {
      data = await this.zernio.replyToGoogleBusinessReview(
        channel.providerAccountId,
        reviewId,
        dto.comment,
      );
    }
    await this.audit(
      user_id,
      auditAction.UPDATE,
      `Replied to Google review ${reviewId}`,
      { channelId, reviewId },
    );
    return { success: true, message: 'Reply posted', data };
  }

  async deleteGbpReviewReply(
    channelId: string,
    reviewId: string,
    user_id: string | null,
    scopeProfileId?: Types.ObjectId,
  ) {
    const channel = await this.requireGbpChannel(channelId, scopeProfileId);
    let data: unknown;
    if (this.flowFactory.resolveChannelFlowMode(channel) === 'tapgro') {
      const withTokens = await this.flowFactory
        .getTapgro()
        .findChannelWithTokens(channelId);
      data = await this.flowFactory
        .getTapgro()
        .deleteReviewReply(withTokens, reviewId);
    } else {
      data = await this.zernio.deleteGoogleBusinessReviewReply(
        channel.providerAccountId,
        reviewId,
      );
    }
    await this.audit(
      user_id,
      auditAction.DELETE,
      `Deleted Google review reply ${reviewId}`,
      { channelId, reviewId },
    );
    return { success: true, message: 'Reply deleted', data };
  }

  async getGbpPerformance(
    channelId: string,
    query: { fromDate?: string; toDate?: string; metrics?: string },
    scopeProfileId?: Types.ObjectId,
  ) {
    const channel = await this.requireGbpChannel(channelId, scopeProfileId);
    if (this.flowFactory.resolveChannelFlowMode(channel) === 'tapgro') {
      const withTokens = await this.flowFactory
        .getTapgro()
        .findChannelWithTokens(channelId);
      const data = await this.flowFactory
        .getTapgro()
        .getPerformance(withTokens, query);
      return { success: true, data };
    }
    const data = await this.zernio.getGoogleBusinessPerformance({
      accountId: channel.providerAccountId,
      fromDate: query.fromDate,
      toDate: query.toDate,
      metrics: query.metrics,
    });
    return { success: true, data };
  }

  async getGbpSearchKeywords(
    channelId: string,
    query: { startMonth?: string; endMonth?: string; pageToken?: string },
    scopeProfileId?: Types.ObjectId,
  ) {
    const channel = await this.requireGbpChannel(channelId, scopeProfileId);
    if (this.flowFactory.resolveChannelFlowMode(channel) === 'tapgro') {
      const withTokens = await this.flowFactory
        .getTapgro()
        .findChannelWithTokens(channelId);
      const data = await this.flowFactory
        .getTapgro()
        .getSearchKeywords(withTokens, query);
      return { success: true, data };
    }
    const data = await this.zernio.getGoogleBusinessSearchKeywords({
      accountId: channel.providerAccountId,
      startMonth: query.startMonth,
      endMonth: query.endMonth,
      pageToken: query.pageToken,
    });
    return { success: true, data };
  }

  // ---------- unified analytics, recommendations, review helpers ----------

  /**
   * Platform-aware analytics:
   * - google_business → GBP performance
   * - facebook / instagram → page / IG insights
   */
  async getChannelAnalytics(
    channelId: string,
    query: { fromDate?: string; toDate?: string; metrics?: string },
    scopeProfileId?: Types.ObjectId,
  ) {
    const channel = scopeProfileId
      ? await this.assertChannelInProfile(channelId, scopeProfileId)
      : await this.findChannelOrFail(channelId);
    if (channel.status === 'disconnected') {
      throw new BadRequestException('Channel is disconnected — reconnect first');
    }

    const flow = this.flowFactory.resolveChannelFlowMode(channel);

    if (channel.platform === 'google_business') {
      const perf = await this.getGbpPerformance(
        channelId,
        query,
        scopeProfileId,
      );
      return {
        success: true,
        data: {
          platform: 'google_business',
          kind: 'gbp_performance',
          metrics: perf.data,
        },
      };
    }

    if (channel.platform === 'facebook' || channel.platform === 'instagram') {
      if (flow === 'tapgro') {
        const withTokens = await this.flowFactory
          .getTapgro()
          .findChannelWithTokens(channelId);
        const raw = await this.flowFactory
          .getTapgro()
          .getMetaInsights(withTokens, query);
        return {
          success: true,
          data: {
            platform: channel.platform,
            kind: 'meta_insights',
            insights: raw,
          },
        };
      }
      const raw =
        channel.platform === 'facebook'
          ? await this.zernio.getFacebookPageInsights({
              accountId: channel.providerAccountId,
              fromDate: query.fromDate,
              toDate: query.toDate,
              metrics: query.metrics,
            })
          : await this.zernio.getInstagramAccountInsights({
              accountId: channel.providerAccountId,
              fromDate: query.fromDate,
              toDate: query.toDate,
              metrics: query.metrics,
            });
      return {
        success: true,
        data: {
          platform: channel.platform,
          kind: 'meta_insights',
          insights: raw,
        },
      };
    }

    throw new BadRequestException(
      `Analytics not available for platform "${channel.platform}"`,
    );
  }

  async getBestTimes(
    channelId: string,
    scopeProfileId?: Types.ObjectId,
  ) {
    const channel = scopeProfileId
      ? await this.assertChannelInProfile(channelId, scopeProfileId)
      : await this.findChannelOrFail(channelId);
    const profile = await this.findProfileOrFail(channel.profile.toString());
    const flow = this.flowFactory.resolveChannelFlowMode(channel);

    if (flow === 'zernio' && profile.provider === 'zernio') {
      const data = await this.zernio.getBestTimeToPost({
        accountId: channel.providerAccountId,
        platform: channel.providerPlatform || undefined,
        profileId: profile.providerProfileId,
      });
      return { success: true, data: { source: 'zernio', ...data } };
    }

    // TapGro-own / fallback heuristics (salon-friendly India evening peaks)
    const slots = [
      { day_of_week: 1, hour: 11, label: 'Monday 11:00', score: 0.72 },
      { day_of_week: 2, hour: 18, label: 'Tuesday 18:00', score: 0.8 },
      { day_of_week: 3, hour: 18, label: 'Wednesday 18:00', score: 0.78 },
      { day_of_week: 4, hour: 19, label: 'Thursday 19:00', score: 0.85 },
      { day_of_week: 5, hour: 17, label: 'Friday 17:00', score: 0.9 },
      { day_of_week: 6, hour: 12, label: 'Saturday 12:00', score: 0.88 },
      { day_of_week: 0, hour: 11, label: 'Sunday 11:00', score: 0.75 },
    ];
    return {
      success: true,
      data: {
        source: 'tapgro_heuristic',
        platform: channel.platform,
        timezone: profile.timezone || 'Asia/Kolkata',
        slots,
        tip: 'Post when your customers browse — evenings and weekends often work best for salons.',
      },
    };
  }

  async getAnalyticsDashboard(
    query: {
      fromDate?: string;
      toDate?: string;
      profileId?: string;
      platform?: string;
      recentPosts?: number;
    },
    scopeProfileId?: Types.ObjectId,
  ) {
    const profileId = scopeProfileId?.toString() || query.profileId;
    if (!profileId) {
      throw new BadRequestException('profileId is required');
    }
    const profile = await this.findProfileOrFail(profileId);
    const toDate = query.toDate || new Date().toISOString().slice(0, 10);
    const fromDate =
      query.fromDate ||
      new Date(Date.now() - 30 * 86400000).toISOString().slice(0, 10);

    if (profile.provider === 'zernio') {
      const data = await this.zernio.getAnalyticsDashboard({
        fromDate,
        toDate,
        profileId: profile.providerProfileId,
        platform: query.platform || 'all',
        recentPosts: query.recentPosts ? Number(query.recentPosts) : 5,
        compare: 'previous_period',
      });
      return { success: true, data: { source: 'zernio', ...data } };
    }

    const channels = await this.channelModel.find({
      profile: profile._id,
      status: { $ne: 'disconnected' },
    });
    const byPlatform: Record<string, number> = {};
    for (const c of channels) {
      byPlatform[c.platform] = (byPlatform[c.platform] || 0) + 1;
    }
    return {
      success: true,
      data: {
        source: 'tapgro',
        fromDate,
        toDate,
        channelsConnected: channels.length,
        byPlatform,
        tip: 'Open each channel’s Analytics tab for Meta insights or Google performance.',
      },
    };
  }

  /** Star breakdown + unanswered count for GBP reviews. */
  async getReviewsSummary(
    channelId: string,
    scopeProfileId?: Types.ObjectId,
  ) {
    const listed = await this.listGbpReviews(
      channelId,
      { pageSize: 50 },
      scopeProfileId,
    );
    const payload = listed.data as {
      reviews?: Array<{
        rating?: number;
        starRating?: string;
        reviewReply?: unknown;
      }>;
      averageRating?: number;
      totalReviewCount?: number;
    };
    const reviews = payload.reviews || [];
    const stars: Record<string, number> = {
      '1': 0,
      '2': 0,
      '3': 0,
      '4': 0,
      '5': 0,
    };
    let unanswered = 0;
    for (const r of reviews) {
      const rating =
        r.rating ||
        ({ ONE: 1, TWO: 2, THREE: 3, FOUR: 4, FIVE: 5 }[
          String(r.starRating || '') as 'ONE'
        ] as number) ||
        0;
      if (rating >= 1 && rating <= 5) stars[String(rating)]++;
      if (!r.reviewReply) unanswered++;
    }
    return {
      success: true,
      data: {
        averageRating: payload.averageRating ?? null,
        totalReviewCount: payload.totalReviewCount ?? reviews.length,
        sampleSize: reviews.length,
        unanswered,
        answered: reviews.length - unanswered,
        starDistribution: stars,
      },
    };
  }

  /** Templated reply suggestions for a Google review (works offline + with live review). */
  async suggestReviewReplies(
    channelId: string,
    reviewId: string | undefined,
    dto: SuggestReviewReplyDto,
    scopeProfileId?: Types.ObjectId,
  ) {
    const channel = await this.requireGbpChannel(channelId, scopeProfileId);
    let rating = dto.rating;
    let reviewText = dto.reviewText || '';
    let reviewerName = dto.reviewerName || 'there';

    if (reviewId) {
      const one = await this.getGbpReview(
        channelId,
        reviewId,
        {},
        scopeProfileId,
      );
      const review =
        (one.data as { review?: Record<string, unknown> }).review ||
        (one.data as { reviews?: Array<Record<string, unknown>> }).reviews?.[0];
      if (review) {
        rating =
          rating ||
          (typeof review.rating === 'number' ? review.rating : undefined) ||
          ({ ONE: 1, TWO: 2, THREE: 3, FOUR: 4, FIVE: 5 }[
            String(review.starRating || '') as 'ONE'
          ] as number);
        reviewText =
          reviewText ||
          String(review.comment || (review as { text?: string }).text || '');
        const reviewer = review.reviewer as
          | { displayName?: string }
          | undefined;
        if (reviewer?.displayName) {
          reviewerName = reviewer.displayName.split(' ')[0] || reviewerName;
        }
      }
    }

    const stars = Math.min(5, Math.max(1, Number(rating) || 3));
    const business =
      dto.businessName ||
      channel.displayName ||
      channel.username ||
      'our salon';
    const first = reviewerName;

    const suggestions =
      stars >= 5
        ? [
            `Thank you so much, ${first}! We're thrilled you enjoyed your visit to ${business}. Hope to see you again soon 💕`,
            `Thanks ${first}! Your kind words mean a lot to the ${business} team. Can't wait to pamper you again!`,
            `Grateful for your 5-star review, ${first}! Come back anytime — we'd love to take care of you again at ${business}.`,
          ]
        : stars === 4
          ? [
              `Thank you ${first}! We're glad you had a good experience at ${business}. If anything could have made it perfect, tell us — we always want to improve.`,
              `Thanks for the lovely review, ${first}! We hope to earn that 5th star next time you visit ${business}.`,
            ]
          : stars === 3
            ? [
                `Thank you for the feedback, ${first}. We're sorry your visit to ${business} wasn't everything you hoped for — please message us so we can make it right.`,
                `Hi ${first}, we appreciate your honesty. The ${business} team would love another chance to improve your experience.`,
              ]
            : [
                `Hi ${first}, we're truly sorry your experience at ${business} fell short. Please contact us directly so we can resolve this for you.`,
                `Thank you for sharing this, ${first}. This isn't the standard we aim for at ${business}. Reach out to us and we'll make it right.`,
                `We're sorry, ${first}. Please give us a chance to fix this — message ${business} and we'll take care of you.`,
              ];

    return {
      success: true,
      data: {
        channelId: channel.id,
        reviewId: reviewId || null,
        rating: stars,
        suggestions: suggestions.map((text, i) => ({
          id: `s${i + 1}`,
          tone: stars >= 4 ? 'grateful' : stars === 3 ? 'balanced' : 'apology',
          text,
        })),
        tip: 'Edit a suggestion before posting — personal replies convert better.',
      },
    };
  }

  /** Actionable recommendations for a channel (health, reviews, posting). */
  async getChannelRecommendations(
    channelId: string,
    scopeProfileId?: Types.ObjectId,
  ) {
    const channel = scopeProfileId
      ? await this.assertChannelInProfile(channelId, scopeProfileId)
      : await this.findChannelOrFail(channelId);

    type Rec = {
      id: string;
      priority: 'high' | 'medium' | 'low';
      category: string;
      title: string;
      detail: string;
      action?: string;
    };
    const recs: Rec[] = [];

    if (channel.status === 'disconnected' || channel.status === 'needs_reconnect') {
      recs.push({
        id: 'reconnect',
        priority: 'high',
        category: 'health',
        title: 'Reconnect this channel',
        detail: 'Token expired or channel was disconnected. Connect again to post and sync analytics.',
        action: 'connect',
      });
    } else if (channel.status === 'warning' || (channel.issues || []).length) {
      recs.push({
        id: 'fix-health',
        priority: 'medium',
        category: 'health',
        title: 'Run a health check',
        detail: (channel.issues || []).join('; ') || 'Channel reported a warning.',
        action: 'test_health',
      });
    }

    if (channel.platform === 'google_business' && channel.status === 'connected') {
      try {
        const summary = await this.getReviewsSummary(channelId, scopeProfileId);
        const unanswered = (summary.data as { unanswered?: number }).unanswered || 0;
        if (unanswered > 0) {
          recs.push({
            id: 'reply-reviews',
            priority: unanswered >= 3 ? 'high' : 'medium',
            category: 'reviews',
            title: `Reply to ${unanswered} unanswered review${unanswered > 1 ? 's' : ''}`,
            detail:
              'Businesses that reply to reviews get more trust and better local ranking.',
            action: 'open_reviews',
          });
        }
        const avg = (summary.data as { averageRating?: number | null })
          .averageRating;
        if (avg != null && avg < 4) {
          recs.push({
            id: 'improve-rating',
            priority: 'medium',
            category: 'reviews',
            title: 'Improve your Google rating',
            detail: `Average rating is ${avg}. Ask happy clients for reviews and resolve low-star feedback quickly.`,
            action: 'open_reviews',
          });
        }
      } catch {
        recs.push({
          id: 'sync-reviews',
          priority: 'low',
          category: 'reviews',
          title: 'Sync Google reviews',
          detail: 'Could not load reviews yet — try again after reconnecting if this persists.',
          action: 'open_reviews',
        });
      }
      recs.push({
        id: 'gbp-post',
        priority: 'medium',
        category: 'content',
        title: 'Publish a Google update',
        detail: 'Weekly Google posts keep your listing active in Search and Maps.',
        action: 'compose_post',
      });
    }

    if (
      (channel.platform === 'facebook' || channel.platform === 'instagram') &&
      channel.status === 'connected'
    ) {
      recs.push({
        id: 'meta-post',
        priority: 'medium',
        category: 'content',
        title:
          channel.platform === 'instagram'
            ? 'Share an Instagram post'
            : 'Post on your Facebook Page',
        detail:
          channel.platform === 'instagram'
            ? 'Instagram needs an image. Use best-time slots for better reach.'
            : 'Page posts with a clear offer or booking CTA convert well for salons.',
        action: 'compose_post',
      });
      recs.push({
        id: 'meta-analytics',
        priority: 'low',
        category: 'analytics',
        title: 'Check insights',
        detail: 'Review reach and engagement for the last 30 days.',
        action: 'open_analytics',
      });
    }

    if (!recs.length) {
      recs.push({
        id: 'all-good',
        priority: 'low',
        category: 'general',
        title: 'You are in good shape',
        detail: 'Keep posting regularly and reply to new reviews within 24 hours.',
      });
    }

    return {
      success: true,
      data: {
        channelId: channel.id,
        platform: channel.platform,
        status: channel.status,
        recommendations: recs.sort((a, b) => {
          const order = { high: 0, medium: 1, low: 2 };
          return order[a.priority] - order[b.priority];
        }),
      },
    };
  }

  async disconnectChannel(
    id: string,
    user_id: string | null,
    reason = 'Disconnected by admin',
  ) {
    const channel = await this.findChannelOrFail(id);
    if (channel.status !== 'disconnected') {
      try {
        if (this.flowFactory.resolveChannelFlowMode(channel) === 'tapgro') {
          const withTokens = await this.flowFactory
            .getTapgro()
            .findChannelWithTokens(id);
          await this.flowFactory.getTapgro().disconnectRemote(withTokens);
          channel.set({
            accessTokenEnc: '',
            refreshTokenEnc: '',
            tokenExpiresAt: null,
          });
        } else {
          await this.zernio.disconnectAccount(channel.providerAccountId);
        }
      } catch (error) {
        const status =
          error instanceof HttpException
            ? error.getStatus()
            : (error as { status?: number; statusCode?: number }).statusCode ||
              (error as { status?: number }).status;
        if (status !== 404) throw error;
      }
    }
    channel.set({
      status: 'disconnected',
      canPost: false,
      disconnectedAt: new Date(),
      disconnectReason: reason,
    });
    await channel.save();
    await this.audit(
      user_id,
      auditAction.DELETE,
      `Channel disconnected: ${channel.platform} (${channel.username})`,
      channel,
    );
    return { success: true, message: 'Channel disconnected', data: channel };
  }

  async channelSummary() {
    const rows = await this.channelModel.aggregate<{
      _id: string;
      count: number;
    }>([{ $group: { _id: '$status', count: { $sum: 1 } } }]);
    return Object.fromEntries(rows.map((r) => [r._id, r.count]));
  }

  // ================= webhooks =================

  /** account.connected / account.disconnected from Zernio. Never throws. */
  async handleAccountEvent(event: string, payload: Record<string, any>) {
    const account = payload?.account || {};
    const profile = account.profileId
      ? await this.profileModel.findOne({
          providerProfileId: account.profileId,
        })
      : null;
    if (!profile) return { handled: false, reason: 'Unknown profile' };

    try {
      await this.syncProfile(profile);
    } catch (error) {
      this.logger.error(`Webhook sync failed: ${String(error)}`);
    }

    if (
      event === 'account.disconnected' &&
      account.disconnectionType !== 'intentional'
    ) {
      const platform =
        SLUG_BY_ZERNIO_PLATFORM[account.platform] || account.platform;
      const channel = await this.channelModel.findOne({
        providerAccountId: account.accountId,
      });
      if (channel) {
        channel.set({
          status: 'needs_reconnect',
          canPost: false,
          disconnectReason: account.reason || 'Token expired or access removed',
        });
        await channel.save();
      }
      await this.notificationService.notifyAdmins(
        {
          title: `${platform} disconnected for ${profile.name}`,
          message: `${account.username || ''} — ${account.reason || 'Please reconnect the channel.'}`,
          type: 'warning',
          category: 'social',
          link: `/social/profiles/${profile.id}`,
        },
        'read:channel',
      );
    }
    return { handled: true };
  }

  // ================= helpers =================

  private healthFields(h: ZernioAccountHealth | undefined, isActive: boolean) {
    if (!h) {
      return isActive ? {} : { status: 'needs_reconnect', canPost: false };
    }
    const status =
      h.needsReconnect || h.status === 'error'
        ? 'needs_reconnect'
        : h.status === 'warning'
          ? 'warning'
          : 'connected';
    return {
      status,
      canPost: h.canPost ?? status !== 'needs_reconnect',
      canFetchAnalytics: h.canFetchAnalytics ?? true,
      issues: h.issues || [],
    };
  }

  private async saveTest(
    channel: SocialChannelDocument,
    result: {
      mode: string;
      success: boolean;
      message: string;
      postId?: string;
      postUrl?: string;
    },
  ) {
    channel.lastTest = {
      ...result,
      postId: result.postId || '',
      postUrl: result.postUrl || '',
      at: new Date(),
    };
    await channel.save();
    return {
      success: result.success,
      message: result.message,
      data: { channel, test: channel.lastTest },
    };
  }

  private connectResponse(state: string, authUrl: string, expiresAt: Date) {
    return {
      success: true,
      message: 'Open authUrl in the browser to connect the channel',
      data: { authUrl, session: state, expiresAt },
    };
  }

  private async callbackResult(
    session: SocialConnectSession | null,
    status: 'success' | 'error',
    message: string,
    channelId?: string,
  ) {
    const { panelRedirectUrl, customerRedirectUrl } =
      await this.settingsService.getSocialProviderConfig();
    const target = session?.customer ? customerRedirectUrl : panelRedirectUrl;
    let redirect: string | null = null;
    if (target) {
      const url = new URL(target);
      url.searchParams.set('social_connect', status);
      if (session) {
        url.searchParams.set('platform', session.platform);
        url.searchParams.set('session', session.state);
      }
      if (channelId) url.searchParams.set('channelId', channelId);
      url.searchParams.set('message', message);
      redirect = url.toString();
    }
    return { status, message, redirect };
  }

  private describeConnectError(code: string) {
    const known: Record<string, string> = {
      oauth_denied: 'Permission was denied on the platform.',
      no_facebook_pages:
        'No Facebook Page was selected or the user manages no Page.',
      connection_failed: 'The platform refused the connection. Try again.',
      invalid_state: 'The connect link expired. Start again.',
    };
    return known[code] || `Connection failed (${code})`;
  }

  private appBaseUrl() {
    return (this.configService.get<string>('APP_BASE_URL') || '')
      .trim()
      .replace(/\/$/, '');
  }

  private callbackUrlOrNull() {
    const base = this.appBaseUrl();
    return base ? `${base}/api/public/v1/social/connect/callback` : null;
  }

  private webhookUrlOrNull() {
    const base = this.appBaseUrl();
    return base ? `${base}/api/public/v1/webhooks/zernio` : null;
  }

  private requireCallbackUrl() {
    const url = this.callbackUrlOrNull();
    if (!url) {
      throw new BadRequestException(
        'APP_BASE_URL is not set — it is needed for the connect callback URL',
      );
    }
    return url;
  }

  /** Map common aliases (Asia/Calcutta) to IANA names Zernio accepts. */
  private normalizeTimezone(value?: string | null): string {
    const raw = (value || '').trim();
    if (!raw) return '';
    if (raw === 'Asia/Calcutta') return 'Asia/Kolkata';
    return raw;
  }

  private async assertCustomerExists(customerId: string) {
    if (!Types.ObjectId.isValid(customerId)) {
      throw new BadRequestException('Invalid customerId');
    }
    const customer = await this.customerModel.findOne({
      _id: customerId,
      isDeleted: false,
    });
    if (!customer) {
      throw new NotFoundException('Customer not found');
    }
    return customer;
  }

  private async assertCustomerProfileFree(
    customerId: string,
    exceptProfileId?: string,
  ) {
    const query: Record<string, unknown> = { customer: customerId };
    if (exceptProfileId) query._id = { $ne: exceptProfileId };
    if (await this.profileModel.exists(query)) {
      throw new BadRequestException(
        'This customer already has a social profile',
      );
    }
  }

  private async assertProfileNameFree(name: string, exceptId?: string) {
    const query: Record<string, unknown> = {
      name: {
        $regex: `^${name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`,
        $options: 'i',
      },
    };
    if (exceptId) query._id = { $ne: exceptId };
    if (await this.profileModel.exists(query)) {
      throw new BadRequestException(
        'A social profile with this name already exists',
      );
    }
  }

  private async findProfileOrFail(id: string) {
    const profile = Types.ObjectId.isValid(id)
      ? await this.profileModel.findById(id)
      : null;
    if (!profile) {
      throw new NotFoundException('Social profile not found');
    }
    return profile;
  }

  private async findChannelOrFail(id: string) {
    const channel = Types.ObjectId.isValid(id)
      ? await this.channelModel.findById(id)
      : null;
    if (!channel) {
      throw new NotFoundException('Channel not found');
    }
    return channel;
  }

  private async loadPostChannels(channelIds: string[]) {
    const unique = [...new Set(channelIds)];
    const channels = await Promise.all(
      unique.map((id) => this.findChannelOrFail(id)),
    );
    const profileKey = channels[0].profile.toString();
    if (channels.some((c) => !c.profile.equals(channels[0].profile))) {
      throw new BadRequestException(
        'All channelIds must belong to the same social profile',
      );
    }
    void profileKey;
    return channels;
  }

  private async requireGbpChannel(
    channelId: string,
    scopeProfileId?: Types.ObjectId,
  ) {
    const channel = scopeProfileId
      ? await this.assertChannelInProfile(channelId, scopeProfileId)
      : await this.findChannelOrFail(channelId);
    if (channel.platform !== 'google_business') {
      throw new BadRequestException(
        'Reviews and GBP analytics are only available on google_business channels',
      );
    }
    if (channel.status === 'disconnected') {
      throw new BadRequestException(
        'Channel is disconnected — reconnect Google Business first',
      );
    }
    return channel;
  }

  private async assertPostInScope(
    post: { platforms?: Array<{ accountId?: string | { _id?: string } }> } | null | undefined,
    scopeProfileId?: Types.ObjectId,
  ) {
    if (!post) {
      throw new NotFoundException('Post not found');
    }
    if (!scopeProfileId) return;

    const channels = await this.channelModel
      .find({ profile: scopeProfileId })
      .select('providerAccountId');
    const allowed = new Set(channels.map((c) => c.providerAccountId));
    const accountIds = (post.platforms || [])
      .map((p) =>
        typeof p.accountId === 'string'
          ? p.accountId
          : p.accountId?._id || '',
      )
      .filter(Boolean);

    if (!accountIds.length || accountIds.some((id) => !allowed.has(id))) {
      throw new NotFoundException('Post not found');
    }
  }

  /** Admin actions only; customer-app actions pass null. */
  private async audit(
    user_id: string | null,
    action: string,
    description: string,
    data: unknown,
  ) {
    if (!user_id) return;
    await this.globalService.createAuditTrail(
      {
        updatedBy: user_id,
        action,
        description,
        auditType: auditType.SOCIAL_LOG,
      },
      data,
    );
  }
}
