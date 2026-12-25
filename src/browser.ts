// specialist-context/browser: the pure parts of the library, for a page or any program without Node (the site's
// profile showcase, a preview before a confirmation). Nothing here imports node:* nor reads a disk; without `process`,
// the language comes from the Intl locale. Everything here is also exported by the main entry.

// --- types
export { AIS, AI_NAME, KIND_SEGMENT, PROJECT_SEGMENT, CLIENT_NAMES, aiOfClientName, itemId, type Ai, type ItemKind, type Scope, type Lever, type ContextItem, type Profile, type ProfilesConfig } from './core/controller/types.ts'
export type { Catalog, CatalogItem, Pack, InstallSpec, OS, SecurityCheck, SecurityFinding, SealLevel } from './core/types.ts'

// --- profiles
export {
  defaultProfiles,
  mergeProfiles,
  findProfile,
  matches,
  suggestProfile,
  confidentProfile,
  profileScore,
  isProfileId,
  cleanTools,
  toolsFor,
  pinMatch,
  DEFAULT_PROFILE_IDS,
  RESERVED_PROFILE_IDS,
  type ProfileCandidate,
} from './core/controller/profiles.ts'

// --- sharing, previewing and explaining a profile
export {
  sharedFromProfile,
  sharedSides,
  profileFromShared,
  withDependencies,
  freeProfileId,
  catalogLookup,
  itemSeal,
  isAdvancedItem,
  itemTokens,
  catalogWeight,
  sealCounts,
  SEALS,
  PROFILE_ID_MAX,
  type SharedProfile,
  type Seal,
  type Weight,
} from './core/controller/share.ts'
export { profilePreview, type ProfilePreview, type PreviewItem } from './core/controller/showcase.ts'
export { filesThatChange, enabledSecurity, type EnabledSecurity } from './core/controller/explain.ts'

// --- the project manifest (specialist.json): reading, checking, comparing and building it (pure; also in specialist-context/browser)
export {
  PROJECT_MANIFEST_FILE,
  PROJECT_MANIFEST_VERSION,
  PROJECT_KINDS,
  PROJECT_PROFILE_ID,
  needsCommit,
  parseProjectManifest,
  checkProjectManifest,
  analyzedCommit,
  diffProjectManifest,
  projectEntriesFromItems,
  projectManifestToDisk,
  projectManifestText,
  projectProfile,
  type ProjectEntry,
  type ProjectProfile,
  type ProjectManifest,
  type ProjectProblem,
  type ProjectProblemCode,
  type AnalyzedCommit,
  type InstalledFolder,
  type InstalledState,
  type ProjectDiff,
} from './core/controller/project-manifest.ts'
// --- the catalog link, ranking and token estimates
export { createCatalogLinker, mcpName, type CatalogLinker, type CatalogTag } from './core/controller/catalog-link.ts'
export { createIndex, search, stem, terms, words, synonyms, type RankDoc, type RankIndex, type RankResult } from './core/controller/ranking.ts'
export { estimateTokens, formatTokens, CHARS_PER_TOKEN } from './core/controller/tokens.ts'

// --- editing JSON text in place (also with comments), and the tools of a connector a profile turns off
export {
  jsonSpans,
  nodeAt,
  withoutChild,
  textChange,
  undoTextChange,
  plainJson,
  parseJsonc,
  memberText,
  setMember,
  removeMember,
  removeItem,
  type JsonNode,
  type TextChange,
  type SetMemberOptions,
} from './core/controller/json-edit.ts'
export {
  applyEdit,
  undoEdit,
  ruleName,
  denyRule,
  isAmbiguousConnector,
  NEW_SETTINGS,
  settingsShape,
  denyRules,
  addDeny,
  removeDeny,
  setEnabledTools,
  restoreEnabledTools,
  codexToolLists,
  toolLists,
  TOOL_LISTS,
  isListAi,
  setToolList,
  restoreToolList,
  openCodeTool,
  openCodeDenies,
  addPermissions,
  removePermissions,
  type TextEdit,
  type EnabledToolsEdit,
  type ListAi,
} from './core/controller/tool-filter-text.ts'

// --- Claude Code hooks and permissions, secrets in configuration text and the security report (the pure parts)
export {
  hooksFrom,
  permissionsFrom,
  hookRun,
  hookTarget,
  hookHasPlainSecret,
  ruleParts,
  isBroadAllow,
  CONTEXT_EVENTS,
  PERMISSION_LISTS,
  type HookEntry,
  type HookRun,
  type HookSource,
  type HooksAndPermissions,
  type PermissionList,
  type PermissionMode,
  type PermissionRule,
  type SettingsSource,
} from './core/controller/hooks-and-permissions.ts'
export { maskSecrets, hasKeyFormat, isPlainSecretEntry, isVariableReference, isSecretName, isPlainSetting, SECRET_NAME, MASK } from './core/controller/secrets.ts'
export {
  buildSecurityReport,
  reportExitCode,
  securityReportText,
  securityReportMarkdown,
  securityReportJson,
  pathMasker,
  launchedPackage,
  isUnpinned,
  SIGNAL_KINDS,
  type SecurityReport,
  type SecurityReportInput,
  type ReportItem,
  type ReportSignal,
  type ReportHook,
  type ReportPermission,
  type ReportServer,
  type SignalKind,
} from './core/controller/security-report.ts'

// --- texts and language
export { t, type Texts } from './core/texts.ts'
export { language, type Language } from './core/language.ts'
