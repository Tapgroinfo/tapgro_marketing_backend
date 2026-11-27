import {
  BadGatewayException,
  BadRequestException,
  Injectable,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { SettingsService } from '../../settings/settings.service';
import type { FlowConnectedAccount } from './social-flow.types';

const GOOGLE_SCOPES = [
  'https://www.googleapis.com/auth/business.manage',
  'openid',
  'email',
  'profile',
].join(' ');

type GoogleTokenResponse = {
  access_token?: string;
  refresh_token?: string;
  expires_in?: number;
  token_type?: string;
  error?: string;
  error_description?: string;
};

type GbpAccount = { name?: string; accountName?: string };
type GbpLocation = {
  name?: string;
  title?: string;
  storefrontAddress?: { locality?: string };
  metadata?: { placeId?: string };
};

@Injectable()
export class GoogleClient {
  constructor(
    private readonly settingsService: SettingsService,
    private readonly configService: ConfigService,
  ) {}

  async getAuthUrl(state: string, redirectUri?: string): Promise<string> {
    const { clientId } = await this.requireApp();
    const redirect = redirectUri || (await this.resolveRedirectUri());
    const params = new URLSearchParams({
      client_id: clientId,
      redirect_uri: redirect,
      response_type: 'code',
      scope: GOOGLE_SCOPES,
      access_type: 'offline',
      prompt: 'consent',
      state,
      include_granted_scopes: 'true',
    });
    return `https://accounts.google.com/o/oauth2/v2/auth?${params}`;
  }

  async exchangeCode(
    code: string,
    redirectUri?: string,
  ): Promise<{
    accessToken: string;
    refreshToken?: string;
    expiresAt: Date | null;
  }> {
    const { clientId, clientSecret } = await this.requireApp();
    const redirect = redirectUri || (await this.resolveRedirectUri());
    const res = await fetch('https://oauth2.googleapis.com/token', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        code,
        client_id: clientId,
        client_secret: clientSecret,
        redirect_uri: redirect,
        grant_type: 'authorization_code',
      }),
    });
    const json = (await res.json()) as GoogleTokenResponse;
    if (!res.ok || !json.access_token) {
      throw new BadGatewayException(
        json.error_description || json.error || 'Google token exchange failed',
      );
    }
    return {
      accessToken: json.access_token,
      refreshToken: json.refresh_token,
      expiresAt: json.expires_in
        ? new Date(Date.now() + json.expires_in * 1000)
        : null,
    };
  }

  async refreshAccessToken(refreshToken: string): Promise<{
    accessToken: string;
    expiresAt: Date | null;
  }> {
    const { clientId, clientSecret } = await this.requireApp();
    const res = await fetch('https://oauth2.googleapis.com/token', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        client_id: clientId,
        client_secret: clientSecret,
        refresh_token: refreshToken,
        grant_type: 'refresh_token',
      }),
    });
    const json = (await res.json()) as GoogleTokenResponse;
    if (!res.ok || !json.access_token) {
      throw new BadGatewayException(
        json.error_description || 'Google token refresh failed',
      );
    }
    return {
      accessToken: json.access_token,
      expiresAt: json.expires_in
        ? new Date(Date.now() + json.expires_in * 1000)
        : null,
    };
  }

  async resolveLocations(
    accessToken: string,
  ): Promise<FlowConnectedAccount[]> {
    const accounts = await this.listAccounts(accessToken);
    if (!accounts.length) {
      throw new BadRequestException(
        'No Google Business Profile accounts found for this Google user.',
      );
    }

    const out: FlowConnectedAccount[] = [];
    for (const account of accounts) {
      const accountName = account.name;
      if (!accountName) continue;
      const locations = await this.listLocations(accessToken, accountName);
      for (const loc of locations) {
        if (!loc.name) continue;
        out.push({
          providerAccountId: `gbp_${loc.name.replace(/\//g, '_')}`,
          platform: 'google_business',
          providerPlatform: 'googlebusiness',
          username: loc.title || loc.name,
          displayName: loc.title || loc.name,
          accessToken,
          externalAccountId: accountName,
          externalLocationName: loc.name,
          canPost: true,
          canFetchAnalytics: true,
        });
      }
    }

    if (!out.length) {
      throw new BadRequestException(
        'No Google Business locations found. Add a location in Google Business Profile first.',
      );
    }
    // Auto-pick first location (documented); FE can reconnect if wrong.
    return [out[0]];
  }

  async createLocalPost(opts: {
    accessToken: string;
    locationName: string;
    summary: string;
    mediaUrl?: string;
    topicType?: string;
    callToAction?: { type: string; url: string };
  }): Promise<{ name?: string; searchUrl?: string }> {
    const body: Record<string, unknown> = {
      languageCode: 'en',
      summary: opts.summary,
      topicType: opts.topicType || 'STANDARD',
    };
    if (opts.callToAction) {
      body.callToAction = {
        actionType: opts.callToAction.type,
        url: opts.callToAction.url,
      };
    }
    if (opts.mediaUrl) {
      body.media = [
        {
          mediaFormat: 'PHOTO',
          sourceUrl: opts.mediaUrl,
        },
      ];
    }
    return this.apiJson(
      opts.accessToken,
      'POST',
      `https://mybusiness.googleapis.com/v4/${opts.locationName}/localPosts`,
      body,
    );
  }

  async listReviews(
    accessToken: string,
    accountId: string,
    locationName: string,
    query?: { pageSize?: number; pageToken?: string },
  ) {
    const params = new URLSearchParams();
    if (query?.pageSize) params.set('pageSize', String(query.pageSize));
    if (query?.pageToken) params.set('pageToken', query.pageToken);
    const qs = params.toString() ? `?${params}` : '';
    // locationName is already "locations/123"; reviews live under account+location
    const locId = locationName.replace(/^locations\//, '');
    const accPath = accountId.startsWith('accounts/')
      ? accountId
      : `accounts/${accountId}`;
    return this.apiJson(
      accessToken,
      'GET',
      `https://mybusiness.googleapis.com/v4/${accPath}/locations/${locId}/reviews${qs}`,
    );
  }

  async getReview(
    accessToken: string,
    accountId: string,
    locationName: string,
    reviewId: string,
  ) {
    const locId = locationName.replace(/^locations\//, '');
    const accPath = accountId.startsWith('accounts/')
      ? accountId
      : `accounts/${accountId}`;
    return this.apiJson(
      accessToken,
      'GET',
      `https://mybusiness.googleapis.com/v4/${accPath}/locations/${locId}/reviews/${reviewId}`,
    );
  }

  async replyToReview(
    accessToken: string,
    accountId: string,
    locationName: string,
    reviewId: string,
    comment: string,
  ) {
    const locId = locationName.replace(/^locations\//, '');
    const accPath = accountId.startsWith('accounts/')
      ? accountId
      : `accounts/${accountId}`;
    return this.apiJson(
      accessToken,
      'PUT',
      `https://mybusiness.googleapis.com/v4/${accPath}/locations/${locId}/reviews/${reviewId}/reply`,
      { comment },
    );
  }

  async deleteReviewReply(
    accessToken: string,
    accountId: string,
    locationName: string,
    reviewId: string,
  ) {
    const locId = locationName.replace(/^locations\//, '');
    const accPath = accountId.startsWith('accounts/')
      ? accountId
      : `accounts/${accountId}`;
    return this.apiJson(
      accessToken,
      'DELETE',
      `https://mybusiness.googleapis.com/v4/${accPath}/locations/${locId}/reviews/${reviewId}/reply`,
    );
  }

  async getPerformance(
    accessToken: string,
    locationName: string,
    opts: { fromDate?: string; toDate?: string; metrics?: string },
  ) {
    const end = opts.toDate || new Date().toISOString().slice(0, 10);
    const start =
      opts.fromDate ||
      new Date(Date.now() - 30 * 86400000).toISOString().slice(0, 10);
    const metrics = (
      opts.metrics ||
      'BUSINESS_IMPRESSIONS_DESKTOP_MAPS,BUSINESS_IMPRESSIONS_MOBILE_SEARCH,CALL_CLICKS,WEBSITE_CLICKS,BUSINESS_DIRECTION_REQUESTS'
    ).split(',');

    const body = {
      dailyRange: {
        startDate: this.splitDate(start),
        endDate: this.splitDate(end),
      },
      dailyMetrics: metrics,
    };
    return this.apiJson(
      accessToken,
      'POST',
      `https://businessprofileperformance.googleapis.com/v1/${locationName}:fetchMultiDailyMetricsTimeSeries`,
      body,
    );
  }

  async getSearchKeywords(
    accessToken: string,
    locationName: string,
    opts: { startMonth?: string; endMonth?: string; pageToken?: string },
  ) {
    const params = new URLSearchParams();
    if (opts.pageToken) params.set('pageToken', opts.pageToken);
    // Monthly search keywords impressions
    const qs = params.toString() ? `?${params}` : '';
    return this.apiJson(
      accessToken,
      'GET',
      `https://businessprofileperformance.googleapis.com/v1/${locationName}/searchkeywords/impressions/monthly${qs}`,
    );
  }

  async resolveRedirectUri(override?: string): Promise<string> {
    if (override) return override;
    const config = await this.settingsService.getSocialProviderConfig();
    if (config.google?.redirectUri) return config.google.redirectUri;
    const base = (
      this.configService.get<string>('APP_BASE_URL') || ''
    ).replace(/\/$/, '');
    if (!base) {
      throw new BadRequestException(
        'APP_BASE_URL is required for Google OAuth redirect',
      );
    }
    return `${base}/api/public/v1/social/connect/callback`;
  }

  private async listAccounts(accessToken: string): Promise<GbpAccount[]> {
    const res = await this.apiJson<{ accounts?: GbpAccount[] }>(
      accessToken,
      'GET',
      'https://mybusinessaccountmanagement.googleapis.com/v1/accounts',
    );
    return res.accounts || [];
  }

  private async listLocations(
    accessToken: string,
    accountName: string,
  ): Promise<GbpLocation[]> {
    const res = await this.apiJson<{ locations?: GbpLocation[] }>(
      accessToken,
      'GET',
      `https://mybusinessbusinessinformation.googleapis.com/v1/${accountName}/locations?readMask=name,title,storefrontAddress,metadata`,
    );
    return res.locations || [];
  }

  private splitDate(iso: string) {
    const [y, m, d] = iso.split('-').map(Number);
    return { year: y, month: m, day: d };
  }

  private async requireApp() {
    const config = await this.settingsService.getSocialProviderConfig();
    const clientId = config.google?.clientId || '';
    const clientSecret = config.google?.clientSecret || '';
    if (!clientId || !clientSecret) {
      throw new BadRequestException(
        'TapGro Google OAuth is not configured. Set socialProvider.google.clientId and google.clientSecret in settings.',
      );
    }
    return { clientId, clientSecret };
  }

  private async apiJson<T>(
    accessToken: string,
    method: string,
    url: string,
    body?: unknown,
  ): Promise<T> {
    const res = await fetch(url, {
      method,
      headers: {
        Authorization: `Bearer ${accessToken}`,
        ...(body ? { 'Content-Type': 'application/json' } : {}),
      },
      body: body ? JSON.stringify(body) : undefined,
    });
    const text = await res.text();
    let json: T & { error?: { message?: string }; message?: string };
    try {
      json = text ? JSON.parse(text) : ({} as T);
    } catch {
      throw new BadGatewayException(
        `Google API returned non-JSON (${res.status})`,
      );
    }
    if (!res.ok) {
      throw new BadGatewayException(
        json.error?.message ||
          json.message ||
          `Google API error (${res.status})`,
      );
    }
    return json;
  }
}
