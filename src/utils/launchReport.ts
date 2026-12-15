export type ReadinessStatus = 'ok' | 'warning' | 'failed' | 'unverified';

export interface LaunchCheckItemDto {
  id: string;
  title: string;
  status: ReadinessStatus;
  summary: string;
  explanation: string;
  fixSteps?: string[];
  copyValue?: string;
  copyLabel?: string;
  consoleUrl?: string;
  consoleLabel?: string;
}

export interface ManualChecklistItemDto {
  id: string;
  title: string;
  description: string;
  consoleUrl?: string;
  consoleLabel?: string;
  copyValue?: string;
  copyLabel?: string;
}

export interface LaunchReadinessReportDto {
  checkedAtIso: string;
  projectId: string;
  databaseId: string;
  currentHost: string;
  runtimeServiceAccountEmail: string | null;
  adminAccessVerified: boolean;
  strictRulesSafeToDeploy: boolean;
  checks: LaunchCheckItemDto[];
  manualChecklist: ManualChecklistItemDto[];
  effectiveSettings: {
    hasGeminiKey: boolean;
    videoDisabled: boolean;
    videoEnabled: boolean;
    killSwitches: {
      global: boolean;
      image: boolean;
      video: boolean;
      voice: boolean;
    };
    rateLimits: {
      userPerMin: number;
      ipPerMin: number;
    };
    dailyQuotas: {
      chat: number;
      image: number;
      video: number;
      voice: number;
      code: number;
      creator: number;
    };
    globalDailyCaps: {
      chat: number;
      image: number;
      video: number;
      voice: number;
      code: number;
      creator: number;
    };
    storeModes: {
      userQuota: string;
      rateLimit: string;
      globalCap: string;
    };
  };
}

export function statusLabelText(status: ReadinessStatus): string {
  switch (status) {
    case 'ok':
      return 'OK';
    case 'warning':
      return 'Warning';
    case 'failed':
      return 'Failed';
    case 'unverified':
    default:
      return 'Cannot verify automatically';
  }
}

export function formatLaunchReadinessPlainText(
  report: LaunchReadinessReportDto,
  completedManualIds: Record<string, boolean>
): string {
  const lines: string[] = [
    `@GHOST AI — Launch Readiness Report`,
    `Checked at: ${report.checkedAtIso}`,
    `Project ID: ${report.projectId}`,
    `Database ID: ${report.databaseId}`,
    `Current Host: ${report.currentHost}`,
    `Runtime Service Account: ${report.runtimeServiceAccountEmail ?? 'unavailable'}`,
    `Admin Firestore Write Verified: ${report.adminAccessVerified ? 'YES (safe to deploy firestore.rules.strict)' : 'NO (keep current firestore.rules)'}`,
    `Video Studio Disabled by Default: ${report.effectiveSettings.videoDisabled ? 'YES' : 'NO'}`,
    '',
    'LIVE CHECKS:',
  ];

  for (const check of report.checks) {
    lines.push(`- [${statusLabelText(check.status)}] ${check.title}: ${check.summary}`);
  }

  lines.push('', 'MANUAL CHECKLIST:');
  for (const item of report.manualChecklist) {
    const done = Boolean(completedManualIds[item.id]);
    lines.push(`- [${done ? 'x' : ' '}] ${item.title}`);
  }

  lines.push(
    '',
    'EFFECTIVE NON-SECRET SETTINGS:',
    `- GEMINI_API_KEY present: ${report.effectiveSettings.hasGeminiKey ? 'yes' : 'no'}`,
    `- Store modes: userQuota=${report.effectiveSettings.storeModes.userQuota}, rateLimit=${report.effectiveSettings.storeModes.rateLimit}, globalCap=${report.effectiveSettings.storeModes.globalCap}`,
    `- Rate limits: user=${report.effectiveSettings.rateLimits.userPerMin}/min, ip=${report.effectiveSettings.rateLimits.ipPerMin}/min`,
    `- Daily quotas: chat=${report.effectiveSettings.dailyQuotas.chat}, image=${report.effectiveSettings.dailyQuotas.image}, video=${report.effectiveSettings.dailyQuotas.video}, voice=${report.effectiveSettings.dailyQuotas.voice}, code=${report.effectiveSettings.dailyQuotas.code}, creator=${report.effectiveSettings.dailyQuotas.creator}`,
    `- Global caps: chat=${report.effectiveSettings.globalDailyCaps.chat}, image=${report.effectiveSettings.globalDailyCaps.image}, video=${report.effectiveSettings.globalDailyCaps.video}, voice=${report.effectiveSettings.globalDailyCaps.voice}, code=${report.effectiveSettings.globalDailyCaps.code}, creator=${report.effectiveSettings.globalDailyCaps.creator}`
  );

  return lines.join('\n');
}
