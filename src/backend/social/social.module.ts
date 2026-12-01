import { Module } from '@nestjs/common';
import { MongooseModule } from '@nestjs/mongoose';
import {
  SocialChannel,
  SocialChannelSchema,
  SocialConnectSession,
  SocialConnectSessionSchema,
  SocialPost,
  SocialPostSchema,
  SocialProfile,
  SocialProfileSchema,
} from '../../db/schemas/social.schema';
import { Platform, PlatformSchema } from '../../db/schemas/platform.schema';
import {
  Customer,
  CustomerSchema,
} from '../../db/schemas/customer.schema';
import { SettingsModule } from '../settings/settings.module';
import { LeadModule } from '../lead/lead.module';
import { SocialController, SocialPublicController } from './social.controller';
import { WebhookController } from './webhook.controller';
import { AdsController } from './ads.controller';
import { SocialService } from './social.service';
import { AdsService } from './ads.service';
import { ZernioClient } from './zernio.client';
import { MetaClient } from './providers/meta.client';
import { GoogleClient } from './providers/google.client';
import { TapgroFlowService } from './providers/tapgro.flow';
import { SocialFlowFactory } from './providers/social-flow.factory';
import { SocialTokenCrypto } from './providers/token-crypto';

@Module({
  imports: [
    MongooseModule.forFeature([
      { name: SocialProfile.name, schema: SocialProfileSchema },
      { name: SocialChannel.name, schema: SocialChannelSchema },
      { name: SocialConnectSession.name, schema: SocialConnectSessionSchema },
      { name: SocialPost.name, schema: SocialPostSchema },
      { name: Platform.name, schema: PlatformSchema },
      { name: Customer.name, schema: CustomerSchema },
    ]),
    SettingsModule,
    LeadModule,
  ],
  controllers: [
    SocialController,
    SocialPublicController,
    WebhookController,
    AdsController,
  ],
  providers: [
    SocialService,
    AdsService,
    ZernioClient,
    MetaClient,
    GoogleClient,
    TapgroFlowService,
    SocialFlowFactory,
    SocialTokenCrypto,
  ],
  exports: [SocialService, AdsService, ZernioClient],
})
export class SocialModule {}
