// The library API of specialist-context: the context controller for other programs (the manager uses it in place of
// its own copy). The CLI and the MCP connector are built on the same functions.
//
// Node only: the controller reads and writes the AI configuration folders and ~/.specialist-agent.

// --- the controller
export {
  createController,
  LibraryError,
  HOME_FOLDER,
  PROFILES_FILE,
  REMOVED_FOLDER,
  type Controller,
  type ControllerOptions,
  type Summary,
  type Recommendation,
  type Change,
  type ChangeResult,
  type ConnectorTools,
  type AutoResult,
  type Match,
  type StoreOptions,
  type ApprovedOptions,
  type RemoveConnectorOptions,
  type MeasureRunOptions,
  type SaveProfileOptions,
  type ProfileExplanation,
  type SecurityReportOptions,
} from './core/node/controller/controller.ts'

// --- types shared by every part
export {
  AIS,
  AI_NAME,
  CLIENT_NAMES,
  aiOfClientName,
  KIND_SEGMENT,
  PROJECT_SEGMENT,
  itemId,
  type Ai,
  type ItemKind,
  type Scope,
  type Lever,
  type PluginPart,
  type ContextItem,
  type StoredItem,
  type CreatedEntry,
  type ProfileState,
  type StoredBefore,
  type Manifest,
  type Profile,
  type ProfilesConfig,
} from './core/controller/types.ts'
export type { Catalog, CatalogItem, Pack, InstallSpec, OS, SecurityCheck, SecurityFinding, SealLevel } from './core/types.ts'

// --- the AI adapters
export {
  fingerprint,
  isProtected,
  serverCommand,
  skillsIn,
  markdownsIn,
  instructionsIn,
  mcpItem,
  mcpItemsFromJson,
  routerIn,
  offInConfig,
  measurementKey,
  withPluginRoot,
  type Launch,
  type ServerEntry,
  type Adapter,
  type Environment,
  type Env,
  type McpConfig,
  type RouterPlan,
  type SkillsOptions,
  type MarkdownOptions,
  type McpOptions,
} from './core/node/controller/adapter.ts'
export { createClaudeAdapter, claudePaths } from './core/node/controller/claude.ts'
export { createCursorAdapter, cursorPaths, ruleCost } from './core/node/controller/cursor.ts'
export { createCodexAdapter, codexPaths } from './core/node/controller/codex.ts'
export { TABLE_AIS, createTableAdapter, sharedSkillsOwner, triggerCost, type TableAi } from './core/node/controller/table-adapter.ts'

// --- the library and the shared home-folder format
export { createLibrary, storedRef, writeJsonLike, LIBRARY_FOLDER, MANIFEST_FILE, type Library, type ManifestState } from './core/node/controller/library.ts'
export {
  createBackup,
  type BackupContext,
  type ExportedFile,
  type ExportedItem,
  type LeftOutReason,
  type LibraryExport,
  type LibraryImport,
  type ImportStatus,
  type ImportedItem,
  type ImportResult,
  type ImportOptions,
} from './core/node/controller/backup.ts'
export {
  MANIFEST_VERSION,
  manifestFromDisk,
  manifestToDisk,
  profilesConfigFromDisk,
  withPinned,
  withProfile,
  withoutProfile,
  withBudget,
  profileToDisk,
  backupManifestToDisk,
  backupManifestFromDisk,
  autoStateFromDisk,
  autoStateToDisk,
  measurementsFromDisk,
  measurementsToDisk,
  kindFromDisk,
  kindToDisk,
  leverFromDisk,
  leverToDisk,
  type AutoState,
  type Measurements,
} from './core/node/controller/store-format.ts'
export {
  FileError,
  ChangedMeanwhileError,
  SourceLeftError,
  FileBusyError,
  checkUnchanged,
  copyWhole,
  move,
  restrictToOwner,
  withOwnerLock,
  OWNER_LOCK_STALE_MS,
  OWNER_LOCK_WAIT_MS,
  readConfigJson,
  readConfigJsonc,
  readJson,
  readText,
  readTextStrict,
  writeConfig,
  writeJson,
  writeText,
  type MoveOps,
  type OperationBackups,
  type WriteOptions,
} from './core/node/controller/files.ts'
// Deleting and copying folders safely on Windows paths with non-ASCII letters, and the MCP servers of a Claude Code plugin.
export { remove } from './core/node/controller/remove.ts'
export { copyTree, fsyncFile, fsyncFolder, type CopyOptions } from './core/node/controller/copy.ts'
export { pluginServers, serversOfMcpFile } from './core/node/controller/plugin-servers.ts'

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
  AUTO_MIN_SCORE,
  AUTO_MARGIN,
  AUTO_MIN_TERMS,
  type ProfileCandidate,
} from './core/controller/profiles.ts'

// --- sharing, previewing and explaining a profile (pure; also in specialist-context/browser)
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
export { BASE_FOLDER, gitHead, projectFolder, installedFolder, withFolderCommits, readProjectManifest, type ProjectFolders } from './core/node/controller/project.ts'

// --- automatic mode
export { readAutoState, writeAutoState, inCooldown, withLock, AUTO_FILE, LOCK_FILE } from './core/node/controller/auto.ts'

// --- measuring MCP servers and token cost
export {
  measureServer,
  inspectServer,
  measureAll,
  readMeasurements,
  MEASUREMENTS_FILE,
  MEASURE_CONCURRENCY,
  type MeasureOptions,
  type MeasureTarget,
  type MeasureResult,
  type ServerInspection,
} from './core/node/controller/measure.ts'
export {
  estimateTokens,
  listingCost,
  toolCost,
  fullMcpCost,
  mcpNamesCost,
  formatTokens,
  CHARS_PER_TOKEN,
  SKILL_DESCRIPTION_LIMIT,
  UNMEASURED_MCP,
  type McpTool,
} from './core/controller/tokens.ts'

// --- the router, the connector names and the manager's names
export { ROUTER_NAME, SERVER_NAME, SERVER_ARGS, MANAGER_ROUTER_NAME, MANAGER_SERVER_NAME, ROUTER_DESCRIPTION, routerSkill, routerRule } from './core/controller/router.ts'

// --- the per-message hook
export {
  HOOK_COMMAND,
  PORTABLE_HOOK_COMMAND,
  UNDO_COMMAND,
  MAX_HOOK_CONTEXT,
  AUTO_COOLDOWN_MIN,
  hookPrompt,
  hookContext,
  hookOutput,
  autoContext,
  undoCommand,
  type Suggestion,
} from './core/controller/hook.ts'
export { hookState, setHook, type HookState } from './core/node/controller/hook.ts'

// --- ranking, front matter, TOML, server descriptions and the catalog link
export { createIndex, search, stem, terms, words, synonyms, type RankDoc, type RankIndex, type RankResult } from './core/controller/ranking.ts'
export { parseFrontmatter, asText, firstLine, type Frontmatter, type FrontmatterValue } from './core/controller/frontmatter.ts'
export { parseToml, setKey, appendTable, removeTable, tableByPath, keyDefined, keyParts, tomlKey, tomlValue, type TomlTable, type TomlInput } from './core/controller/toml.ts'
export { serverDescription, commandDescription, descriptionWithoutSecrets, originOf, splitCommand } from './core/controller/mcp-description.ts'
export { createCatalogLinker, mcpName, type CatalogLinker, type CatalogTag } from './core/controller/catalog-link.ts'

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
export {
  createToolFilters,
  TOOL_FILTERS_FILE,
  type ToolFilters,
  type ToolFiltersContext,
  type ToolFilterChange,
  type FilteredConnector,
  type WholeConnector,
  type WholeReason,
  type WantedFilter,
  type FilterState,
} from './core/node/controller/tool-filters.ts'
export { toolFiltersFromDisk, toolFiltersToDisk, toolFilterFromDisk, toolFilterToDisk, TOOL_FILTERS_VERSION, type ToolFilter, type ToolFilterEntry } from './core/node/controller/store-format.ts'

// --- Claude Code hooks and permissions, secrets in configuration text and the security report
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
export {
  SETTINGS_STASH_FILE,
  managedSettingsPaths,
  readHooksAndPermissions,
  stashSetting,
  restoreSetting,
  stashedSettings,
  type HooksReadOptions,
  type SettingResult,
  type StashedSettingInfo,
} from './core/node/controller/hooks-and-permissions.ts'
export { settingsStashFromDisk, settingsStashToDisk, SETTINGS_STASH_VERSION, type SettingsStash, type StashedSetting } from './core/node/controller/store-format.ts'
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
