import {
  BadGatewayException,
  BadRequestException,
  Injectable,
} from '@nestjs/common';
import { SettingsService } from '../../settings/settings.service';
import { META_DEFAULT_GRAPH_VERSION } from '../../../utils/platform.constants';
import type { FlowConnectedAccount } from './social-flow.types';

const META_SCOPES = [
  'pages_show_list',
  'pages_read_engagement',
  'pages_manage_posts',
  'pages_manage_metadata',
  'business_management',
  'instagram_basic',
  'instagram_content_publish',
  'instagram_manage_insights',
].join(',');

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

  async getAuthUrl(redirectUri: string, state: string): Promise<string> {
    const { appId } = await this.requireApp();
    const params = new URLSearchParams({
      client_id: appId,
      redirect_uri: redirectUri,
      state,
      scope: META_SCOPES,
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
