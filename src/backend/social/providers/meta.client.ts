import {
  BadGatewayException,
  BadRequestException,
  Injectable,
} from '@nestjs/common';
import { SettingsService } from '../../settings/settings.service';
import { META_DEFAULT_GRAPH_VERSION } from '../../../utils/platform.constants';
import type { FlowConnectedAccount } from './social-flow.types';

const META_PAGE_SCOPES = [
  'pages_show_list',
  'pages_read_engagement',
  'pages_manage_posts',
  'pages_manage_metadata',
  'business_management',
  'instagram_basic',
  'instagram_content_publish',
  'instagram_manage_insights',
].join(',');

/** Ads + pages (needed to boost Page posts). */
const META_ADS_SCOPES = [
  'ads_management',
  'ads_read',
  'business_management',
  'pages_show_list',
  'pages_read_engagement',
  'pages_manage_posts',
  'pages_manage_metadata',
].join(',');

const GOAL_TO_OBJECTIVE: Record<string, string> = {
  engagement: 'OUTCOME_ENGAGEMENT',
  traffic: 'OUTCOME_TRAFFIC',
  awareness: 'OUTCOME_AWARENESS',
  video_views: 'OUTCOME_ENGAGEMENT',
  lead_generation: 'OUTCOME_LEADS',
  conversions: 'OUTCOME_SALES',
  app_promotion: 'OUTCOME_APP_PROMOTION',
};

const GOAL_TO_OPTIMIZATION: Record<string, string> = {
  engagement: 'POST_ENGAGEMENT',
  traffic: 'LINK_CLICKS',
  awareness: 'REACH',
  video_views: 'THRUPLAY',
  lead_generation: 'LEAD_GENERATION',
  conversions: 'OFFSITE_CONVERSIONS',
  app_promotion: 'APP_INSTALLS',
};

type MetaTokenResponse = {
  access_token?: string;
  token_type?: string;
  expires_in?: number;
  error?: { message?: string; type?: string; code?: number };
};

type MetaPage = {
  id: string;
  name?: string;
  access_token?: string;
  picture?: { data?: { url?: string } };
  instagram_business_account?: { id: string; username?: string };
};

@Injectable()
export class MetaClient {
  constructor(private readonly settingsService: SettingsService) {}

  async getAuthUrl(
    redirectUri: string,
    state: string,
    mode: 'pages' | 'ads' = 'pages',
  ): Promise<string> {
    const { appId } = await this.requireApp();
    const params = new URLSearchParams({
      client_id: appId,
      redirect_uri: redirectUri,
      state,
      scope: mode === 'ads' ? META_ADS_SCOPES : META_PAGE_SCOPES,
      response_type: 'code',
    });
    return `https://www.facebook.com/${await this.graphVersion()}/dialog/oauth?${params}`;
  }

  async exchangeCode(
    code: string,
    redirectUri: string,
  ): Promise<{ accessToken: string; expiresAt: Date | null }> {
    const { appId, appSecret } = await this.requireApp();
    const version = await this.graphVersion();
    const short = await this.getJson<MetaTokenResponse>(
      `https://graph.facebook.com/${version}/oauth/access_token`,
      {
        client_id: appId,
        client_secret: appSecret,
        redirect_uri: redirectUri,
        code,
      },
    );
    if (!short.access_token) {
      throw new BadGatewayException(
        short.error?.message || 'Meta token exchange failed',
      );
    }

    const longLived = await this.getJson<MetaTokenResponse>(
      `https://graph.facebook.com/${version}/oauth/access_token`,
      {
        grant_type: 'fb_exchange_token',
        client_id: appId,
        client_secret: appSecret,
        fb_exchange_token: short.access_token,
      },
    );
    const token = longLived.access_token || short.access_token;
    const expiresIn = longLived.expires_in || short.expires_in;
    return {
      accessToken: token,
      expiresAt: expiresIn
        ? new Date(Date.now() + expiresIn * 1000)
        : null,
    };
  }

  /** Resolve facebook Page and/or Instagram business account after OAuth. */
  async resolveAccounts(
    userAccessToken: string,
    platform: 'facebook' | 'instagram',
  ): Promise<FlowConnectedAccount[]> {
    const version = await this.graphVersion();
    const pagesRes = await this.getJson<{ data?: MetaPage[] }>(
      `https://graph.facebook.com/${version}/me/accounts`,
      {
        access_token: userAccessToken,
        fields:
          'id,name,access_token,picture{url},instagram_business_account{id,username}',
      },
    );
    const pages = pagesRes.data || [];
    if (!pages.length) {
      throw new BadRequestException(
        'No Facebook Pages found for this Meta account. Create or claim a Page first.',
      );
    }

    if (platform === 'facebook') {
      const page = pages[0];
      return [
        {
          providerAccountId: `meta_page_${page.id}`,
          platform: 'facebook',
          providerPlatform: 'facebook',
          username: page.name || page.id,
          displayName: page.name || page.id,
          avatarUrl: page.picture?.data?.url || '',
          accessToken: page.access_token || userAccessToken,
          externalPageId: page.id,
          canPost: true,
          canFetchAnalytics: true,
        },
      ];
    }

    const withIg = pages.find((p) => p.instagram_business_account?.id);
    if (!withIg?.instagram_business_account) {
      throw new BadRequestException(
        'No Instagram professional account linked to your Facebook Pages.',
      );
    }
    const ig = withIg.instagram_business_account;
    return [
      {
        providerAccountId: `meta_ig_${ig.id}`,
        platform: 'instagram',
        providerPlatform: 'instagram',
        username: ig.username || ig.id,
        displayName: ig.username || ig.id,
        avatarUrl: withIg.picture?.data?.url || '',
        accessToken: withIg.access_token || userAccessToken,
        externalPageId: withIg.id,
        externalIgUserId: ig.id,
        canPost: true,
        canFetchAnalytics: true,
      },
    ];
  }

  async debugToken(accessToken: string): Promise<{
    isValid: boolean;
    expiresAt: Date | null;
    scopes: string[];
  }> {
    const { appId, appSecret } = await this.requireApp();
    const version = await this.graphVersion();
    const appToken = `${appId}|${appSecret}`;
    const res = await this.getJson<{
      data?: {
        is_valid?: boolean;
        expires_at?: number;
        scopes?: string[];
      };
      error?: { message?: string };
    }>(`https://graph.facebook.com/${version}/debug_token`, {
      input_token: accessToken,
      access_token: appToken,
    });
    const data = res.data;
    if (!data) {
      return { isValid: false, expiresAt: null, scopes: [] };
    }
    return {
      isValid: !!data.is_valid,
      expiresAt: data.expires_at
        ? new Date(data.expires_at * 1000)
        : null,
      scopes: data.scopes || [],
    };
  }

  async publishFacebookPagePost(opts: {
    pageId: string;
    pageAccessToken: string;
    message: string;
    imageUrl?: string;
    scheduledFor?: Date;
  }): Promise<{ id: string; url?: string }> {
    const version = await this.graphVersion();
    const body: Record<string, string> = {
      access_token: opts.pageAccessToken,
      message: opts.message,
    };
    if (opts.scheduledFor && opts.scheduledFor.getTime() > Date.now() + 60000) {
      body.published = 'false';
      body.scheduled_publish_time = String(
        Math.floor(opts.scheduledFor.getTime() / 1000),
      );
    }
    let path = `${opts.pageId}/feed`;
    if (opts.imageUrl) {
      path = `${opts.pageId}/photos`;
      body.url = opts.imageUrl;
      body.caption = opts.message;
      delete body.message;
    }
    const res = await this.postForm<{ id?: string; post_id?: string }>(
      `https://graph.facebook.com/${version}/${path}`,
      body,
    );
    const id = res.post_id || res.id || '';
    return {
      id,
      url: id ? `https://facebook.com/${id}` : undefined,
    };
  }

  async getFacebookPageInsights(opts: {
    pageId: string;
    pageAccessToken: string;
    fromDate?: string;
    toDate?: string;
    metrics?: string;
  }) {
    const version = await this.graphVersion();
    const until = opts.toDate || new Date().toISOString().slice(0, 10);
    const since =
      opts.fromDate ||
      new Date(Date.now() - 30 * 86400000).toISOString().slice(0, 10);
    const metric =
      opts.metrics ||
      'page_media_view,page_post_engagements,page_follows,page_fan_adds,page_fan_removes';
    return this.getJson<Record<string, unknown>>(
      `https://graph.facebook.com/${version}/${opts.pageId}/insights`,
      {
        access_token: opts.pageAccessToken,
        metric,
        period: 'day',
        since,
        until,
      },
    );
  }

  async getInstagramInsights(opts: {
    igUserId: string;
    pageAccessToken: string;
    fromDate?: string;
    toDate?: string;
    metrics?: string;
  }) {
    const version = await this.graphVersion();
    const until = opts.toDate || new Date().toISOString().slice(0, 10);
    const since =
      opts.fromDate ||
      new Date(Date.now() - 30 * 86400000).toISOString().slice(0, 10);
    const metric =
      opts.metrics || 'reach,views,accounts_engaged,total_interactions';
    // IG insights use unix since/until for some metrics; day period with dates works for many.
    return this.getJson<Record<string, unknown>>(
      `https://graph.facebook.com/${version}/${opts.igUserId}/insights`,
      {
        access_token: opts.pageAccessToken,
        metric,
        period: 'day',
        since,
        until,
      },
    );
  }

  /** Resolve Meta ad account after ads OAuth (TapGro-own meta_ads). */
  async resolveAdAccounts(
    userAccessToken: string,
  ): Promise<FlowConnectedAccount[]> {
    const version = await this.graphVersion();
    const res = await this.getJson<{
      data?: Array<{
        id?: string;
        account_id?: string;
        name?: string;
        account_status?: number;
        currency?: string;
      }>;
    }>(`https://graph.facebook.com/${version}/me/adaccounts`, {
      access_token: userAccessToken,
      fields: 'id,account_id,name,account_status,currency',
      limit: '25',
    });
    const accounts = (res.data || []).filter(
      (a) => a.account_status === 1 || a.account_status === undefined,
    );
    if (!accounts.length) {
      throw new BadRequestException(
        'No active Meta ad accounts found. Create an ad account in Meta Business Manager first.',
      );
    }

    let pageId = '';
    try {
      const pages = await this.getJson<{ data?: MetaPage[] }>(
        `https://graph.facebook.com/${version}/me/accounts`,
        {
          access_token: userAccessToken,
          fields: 'id,name',
          limit: '5',
        },
      );
      pageId = pages.data?.[0]?.id || '';
    } catch {
      // optional for listing ads; required later for boost
    }

    const ad = accounts[0];
    const actId = ad.id?.startsWith('act_')
      ? ad.id
      : `act_${ad.account_id || ad.id}`;
    return [
      {
        providerAccountId: `meta_ads_${actId}`,
        platform: 'meta_ads',
        providerPlatform: 'metaads',
        username: ad.name || actId,
        displayName: ad.name || actId,
        accessToken: userAccessToken,
        externalAccountId: actId,
        externalPageId: pageId,
        canPost: false,
        canFetchAnalytics: true,
        scopes: META_ADS_SCOPES.split(','),
      },
    ];
  }

  async listAdCampaigns(opts: {
    accessToken: string;
    adAccountId: string;
    limit?: number;
  }) {
    const version = await this.graphVersion();
    const act = this.normalizeActId(opts.adAccountId);
    return this.getJson<Record<string, unknown>>(
      `https://graph.facebook.com/${version}/${act}/campaigns`,
      {
        access_token: opts.accessToken,
        fields:
          'id,name,objective,status,effective_status,daily_budget,lifetime_budget,created_time,updated_time',
        limit: String(opts.limit || 50),
      },
    );
  }

  async getAdCampaign(opts: {
    accessToken: string;
    campaignId: string;
  }) {
    const version = await this.graphVersion();
    return this.getJson<Record<string, unknown>>(
      `https://graph.facebook.com/${version}/${opts.campaignId}`,
      {
        access_token: opts.accessToken,
        fields:
          'id,name,objective,status,effective_status,daily_budget,lifetime_budget,created_time,updated_time',
      },
    );
  }

  async createAdCampaign(opts: {
    accessToken: string;
    adAccountId: string;
    name: string;
    goal: string;
    budgetAmount?: number;
    budgetType?: 'daily' | 'lifetime';
    status?: 'ACTIVE' | 'PAUSED';
  }) {
    const version = await this.graphVersion();
    const act = this.normalizeActId(opts.adAccountId);
    const objective = GOAL_TO_OBJECTIVE[opts.goal] || 'OUTCOME_ENGAGEMENT';
    const body: Record<string, string> = {
      access_token: opts.accessToken,
      name: opts.name,
      objective,
      status: opts.status || 'PAUSED',
      special_ad_categories: '[]',
    };
    if (opts.budgetAmount) {
      const cents = String(Math.round(opts.budgetAmount * 100));
      if (opts.budgetType === 'lifetime') body.lifetime_budget = cents;
      else body.daily_budget = cents;
    }
    return this.postForm<Record<string, unknown>>(
      `https://graph.facebook.com/${version}/${act}/campaigns`,
      body,
    );
  }

  async updateCampaignStatus(opts: {
    accessToken: string;
    campaignId: string;
    status: 'ACTIVE' | 'PAUSED';
  }) {
    const version = await this.graphVersion();
    return this.postForm<Record<string, unknown>>(
      `https://graph.facebook.com/${version}/${opts.campaignId}`,
      {
        access_token: opts.accessToken,
        status: opts.status,
      },
    );
  }

  async listAds(opts: {
    accessToken: string;
    adAccountId: string;
    campaignId?: string;
    limit?: number;
  }) {
    const version = await this.graphVersion();
    const act = this.normalizeActId(opts.adAccountId);
    const path = opts.campaignId
      ? `${opts.campaignId}/ads`
      : `${act}/ads`;
    return this.getJson<Record<string, unknown>>(
      `https://graph.facebook.com/${version}/${path}`,
      {
        access_token: opts.accessToken,
        fields:
          'id,name,status,effective_status,adset_id,campaign_id,created_time,updated_time,creative{id,thumbnail_url,object_story_id}',
        limit: String(opts.limit || 50),
      },
    );
  }

  async getAd(opts: { accessToken: string; adId: string }) {
    const version = await this.graphVersion();
    return this.getJson<Record<string, unknown>>(
      `https://graph.facebook.com/${version}/${opts.adId}`,
      {
        access_token: opts.accessToken,
        fields:
          'id,name,status,effective_status,adset_id,campaign_id,created_time,updated_time,creative{id,thumbnail_url,object_story_id,body,title},ad_review_feedback',
      },
    );
  }

  async getAdReview(opts: { accessToken: string; adId: string }) {
    const ad = await this.getAd(opts);
    return {
      adId: ad.id,
      status: ad.effective_status || ad.status,
      configuredStatus: ad.status,
      reviewFeedback: ad.ad_review_feedback || null,
      synced: true,
      source: 'tapgro_meta',
    };
  }

  async getAdInsights(opts: {
    accessToken: string;
    adId: string;
    fromDate?: string;
    toDate?: string;
  }) {
    const version = await this.graphVersion();
    const until = opts.toDate || new Date().toISOString().slice(0, 10);
    const since =
      opts.fromDate ||
      new Date(Date.now() - 30 * 86400000).toISOString().slice(0, 10);
    return this.getJson<Record<string, unknown>>(
      `https://graph.facebook.com/${version}/${opts.adId}/insights`,
      {
        access_token: opts.accessToken,
        fields:
          'impressions,reach,clicks,spend,cpc,ctr,actions,cost_per_action_type,date_start,date_stop',
        time_range: JSON.stringify({ since, until }),
        level: 'ad',
      },
    );
  }

  async updateAdStatus(opts: {
    accessToken: string;
    adId: string;
    status: 'ACTIVE' | 'PAUSED';
  }) {
    const version = await this.graphVersion();
    return this.postForm<Record<string, unknown>>(
      `https://graph.facebook.com/${version}/${opts.adId}`,
      {
        access_token: opts.accessToken,
        status: opts.status,
      },
    );
  }

  /**
   * Boost a Page post: campaign → ad set → ad with object_story_id.
   * budgetAmount is in whole currency units (converted to cents for Meta).
   */
  async boostPagePost(opts: {
    accessToken: string;
    adAccountId: string;
    pageId: string;
    objectStoryId: string;
    name: string;
    goal: string;
    budgetAmount: number;
    budgetType?: 'daily' | 'lifetime';
    countries?: string[];
  }) {
    const version = await this.graphVersion();
    const act = this.normalizeActId(opts.adAccountId);
    const objective = GOAL_TO_OBJECTIVE[opts.goal] || 'OUTCOME_ENGAGEMENT';
    const optimization =
      GOAL_TO_OPTIMIZATION[opts.goal] || 'POST_ENGAGEMENT';
    const cents = String(Math.round(opts.budgetAmount * 100));
    const countries = opts.countries?.length ? opts.countries : ['IN'];

    const campaign = await this.postForm<{ id?: string }>(
      `https://graph.facebook.com/${version}/${act}/campaigns`,
      {
        access_token: opts.accessToken,
        name: `${opts.name} - Campaign`,
        objective,
        status: 'PAUSED',
        special_ad_categories: '[]',
      },
    );
    if (!campaign.id) {
      throw new BadGatewayException('Meta campaign was not created');
    }

    const adSetBody: Record<string, string> = {
      access_token: opts.accessToken,
      name: `${opts.name} - Ad set`,
      campaign_id: campaign.id,
      billing_event: 'IMPRESSIONS',
      optimization_goal: optimization,
      bid_strategy: 'LOWEST_COST_WITHOUT_CAP',
      targeting: JSON.stringify({
        geo_locations: { countries },
      }),
      status: 'PAUSED',
      // Meta requires promoted_object for some objectives when using page posts
      promoted_object: JSON.stringify({ page_id: opts.pageId }),
    };
    if (opts.budgetType === 'lifetime') {
      adSetBody.lifetime_budget = cents;
      const end = new Date(Date.now() + 7 * 86400000);
      adSetBody.end_time = end.toISOString();
    } else {
      adSetBody.daily_budget = cents;
    }

    const adSet = await this.postForm<{ id?: string }>(
      `https://graph.facebook.com/${version}/${act}/adsets`,
      adSetBody,
    );
    if (!adSet.id) {
      throw new BadGatewayException('Meta ad set was not created');
    }

    const storyId = opts.objectStoryId.includes('_')
      ? opts.objectStoryId
      : `${opts.pageId}_${opts.objectStoryId}`;

    const ad = await this.postForm<{ id?: string }>(
      `https://graph.facebook.com/${version}/${act}/ads`,
      {
        access_token: opts.accessToken,
        name: opts.name,
        adset_id: adSet.id,
        creative: JSON.stringify({ object_story_id: storyId }),
        status: 'PAUSED',
      },
    );

    return {
      campaignId: campaign.id,
      adSetId: adSet.id,
      adId: ad.id,
      status: 'PAUSED',
      message:
        'Ad created as PAUSED. Activate when ready; Meta may still review it.',
      source: 'tapgro_meta',
    };
  }

  async listAdsBySpend(opts: {
    accessToken: string;
    adAccountId: string;
    fromDate: string;
    toDate: string;
    limit?: number;
  }) {
    const version = await this.graphVersion();
    const act = this.normalizeActId(opts.adAccountId);
    return this.getJson<Record<string, unknown>>(
      `https://graph.facebook.com/${version}/${act}/insights`,
      {
        access_token: opts.accessToken,
        level: 'ad',
        fields: 'ad_id,ad_name,impressions,clicks,spend,ctr,cpc,reach',
        time_range: JSON.stringify({
          since: opts.fromDate,
          until: opts.toDate,
        }),
        sort: 'spend_descending',
        limit: String(opts.limit || 20),
      },
    );
  }

  async publishInstagramPost(opts: {
    igUserId: string;
    pageAccessToken: string;
    imageUrl: string;
    caption: string;
  }): Promise<{ id: string; url?: string }> {
    const version = await this.graphVersion();
    const creation = await this.postForm<{ id?: string }>(
      `https://graph.facebook.com/${version}/${opts.igUserId}/media`,
      {
        image_url: opts.imageUrl,
        caption: opts.caption,
        access_token: opts.pageAccessToken,
      },
    );
    if (!creation.id) {
      throw new BadGatewayException('Instagram media container was not created');
    }
    const published = await this.postForm<{ id?: string }>(
      `https://graph.facebook.com/${version}/${opts.igUserId}/media_publish`,
      {
        creation_id: creation.id,
        access_token: opts.pageAccessToken,
      },
    );
    return {
      id: published.id || '',
      url: published.id
        ? `https://www.instagram.com/p/${published.id}/`
        : undefined,
    };
  }

  private normalizeActId(adAccountId: string) {
    const raw = (adAccountId || '').trim();
    if (!raw) {
      throw new BadRequestException('adAccountId is required (e.g. act_123)');
    }
    return raw.startsWith('act_') ? raw : `act_${raw}`;
  }

  private async requireApp() {
    const config = await this.settingsService.getSocialProviderConfig();
    const appId = config.meta?.appId || '';
    const appSecret = config.meta?.appSecret || '';
    if (!appId || !appSecret) {
      throw new BadRequestException(
        'TapGro Meta app is not configured. Set socialProvider.meta.appId and meta.appSecret in settings.',
      );
    }
    return { appId, appSecret };
  }

  private async graphVersion() {
    const config = await this.settingsService.getSocialProviderConfig();
    return config.meta?.graphVersion || META_DEFAULT_GRAPH_VERSION;
  }

  private async getJson<T>(
    url: string,
    query: Record<string, string>,
  ): Promise<T> {
    const u = new URL(url);
    for (const [k, v] of Object.entries(query)) u.searchParams.set(k, v);
    const res = await fetch(u.toString());
    const json = (await res.json()) as T & {
      error?: { message?: string };
    };
    if (!res.ok || json.error) {
      throw new BadGatewayException(
        json.error?.message || `Meta API error (${res.status})`,
      );
    }
    return json;
  }

  private async postForm<T>(
    url: string,
    body: Record<string, string>,
  ): Promise<T> {
    const res = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams(body),
    });
    const json = (await res.json()) as T & {
      error?: { message?: string };
    };
    if (!res.ok || json.error) {
      throw new BadGatewayException(
        json.error?.message || `Meta API error (${res.status})`,
      );
    }
    return json;
  }
}
