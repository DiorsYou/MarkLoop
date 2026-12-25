import { createScopedI18n } from '../../lib/i18n';
import {
  workbenchZhCN,
  type WorkbenchMessageKey,
  type WorkbenchMessages,
} from '../../locales/workbench.zh-CN';
import { workbenchEn } from '../../locales/workbench.en';

export type { WorkbenchMessageKey, WorkbenchMessages };

const workbenchScopedI18n = createScopedI18n<WorkbenchMessages>({
  'zh-CN': workbenchZhCN,
  en: workbenchEn,
});

export const tWorkbench = workbenchScopedI18n.translate;
export const useWorkbenchI18n = workbenchScopedI18n.useScopedI18n;
