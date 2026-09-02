import type {
  GmailAppsScriptCaptureRequestV1,
  GmailAppsScriptCaptureResultV1
} from "../integrations/gmail/apps-script-capture-v1";

export type GmailCurrentMessageCaptureCommitInput = Readonly<{
  connectionId: string;
  request: GmailAppsScriptCaptureRequestV1;
  capturedAt: Date;
}>;

export interface GmailCurrentMessageCaptureMutationPort {
  commit(
    ownerId: string,
    input: GmailCurrentMessageCaptureCommitInput
  ): Promise<GmailAppsScriptCaptureResultV1>;
}

export interface GmailCurrentMessageCaptureEntitlementPort {
  canWrite(ownerId: string, now: Date): Promise<boolean>;
}

export interface GmailCurrentMessageCaptureApplicationPorts {
  connectionId: string;
  mutations?: GmailCurrentMessageCaptureMutationPort;
  entitlements?: GmailCurrentMessageCaptureEntitlementPort;
  clock?: () => Date;
}
