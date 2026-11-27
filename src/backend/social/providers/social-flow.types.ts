export type FlowConnectStart = {
  authUrl: string;
  /** Extra query handled by completeConnect (e.g. code for TapGro). */
};

export type FlowConnectedAccount = {
  providerAccountId: string;
  platform: string;
  providerPlatform: string;
  username?: string;
  displayName?: string;
  avatarUrl?: string;
  accessToken?: string;
  refreshToken?: string;
  tokenExpiresAt?: Date | null;
  scopes?: string[];
  externalPageId?: string;
  externalIgUserId?: string;
  externalLocationName?: string;
  externalAccountId?: string;
  canPost?: boolean;
  canFetchAnalytics?: boolean;
};

export type FlowAccountHealth = {
  accountId: string;
  status: 'healthy' | 'warning' | 'error';
  canPost?: boolean;
  canFetchAnalytics?: boolean;
  needsReconnect?: boolean;
  issues?: string[];
};

export type FlowPostResult = {
  _id: string;
  status: string;
  platforms: Array<{
    platform: string;
    accountId: string;
    status: string;
    platformPostUrl?: string;
    errorMessage?: string;
  }>;
};

export type FlowReviewsResult = {
  reviews?: Array<Record<string, unknown>>;
  averageRating?: number;
  totalReviewCount?: number;
  nextPageToken?: string | null;
  accountId?: string;
  locationId?: string;
  success?: boolean;
};