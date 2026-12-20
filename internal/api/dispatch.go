package api

// RPC 方法分发总表（方法名 -> 处理函数）。新增域接口时在此登记。
import (
	"context"
	"encoding/json"
	"net/http"

	"mediadesk-go/internal/store"
)

// ---------- dispatch ----------

func (s *Server) dispatch(ctx context.Context, w http.ResponseWriter, method string, args []json.RawMessage) {
	switch method {
	case "director.prepare", "director.compose":
		s.handleDirectorWriting(ctx, w, args, method == "director.compose")
	case "director.shootingSheet":
		s.handleShootingSheet(w, argString(args, 0))
	case "director.next":
		s.handleDirectorNext(w, argString(args, 0))
	case "director.board":
		s.handleDirectorBoard(ctx, w, args)
	case "director.candidates":
		s.handleDirectorCandidates(w, args)
	case "director.locate":
		s.handleDirectorLocate(w, args)
	case "director.get":
		s.handleDirectorGet(w, args)
	case "director.save":
		s.handleDirectorSave(w, args)
	case "director.promote":
		s.handleDirectorPromote(w, args)
	case "director.generate":
		s.handleDirectorGenerate(ctx, w, args)
	case "playbook.summary":
		s.handlePlaybookSummary(w)
	case "playbook.list":
		s.handlePlaybookList(w, args)
	case "playbook.get":
		s.handlePlaybookGet(w, args)
	case "playbook.createProduct":
		s.handlePlaybookCreateProduct(w, args)
	case "playbook.updateProduct":
		s.handlePlaybookUpdateProduct(w, args)
	case "playbook.saveFact":
		s.handlePlaybookSaveFact(w, args)
	case "playbook.saveIdea":
		s.handlePlaybookSaveIdea(w, args)
	case "playbook.deleteIdea":
		s.handlePlaybookDeleteIdea(w, args)
	case "playbook.promoteIdea":
		s.handlePlaybookPromoteIdea(w, args)
	case "playbook.generateMatrix":
		s.handlePlaybookGenerateMatrix(ctx, w, args)
	case "playbook.listReferences":
		s.handlePlaybookListRefs(w, args)
	case "playbook.addReference":
		s.handlePlaybookAddRef(w, args)
	case "playbook.deleteReference":
		s.handlePlaybookDeleteRef(w, args)
	case "playbook.importReferencesCSV":
		s.handlePlaybookImportRefsCSV(w, args)
	case "playbook.aiScreenReferences":
		s.handlePlaybookAIScreenRefs(ctx, w, args)
	case "playbook.aiBreakdownReference":
		s.handlePlaybookAIBreakdownRef(ctx, w, args)
	case "playbook.listScripts":
		s.handlePlaybookListScripts(w, args)
	case "playbook.getScript":
		s.handlePlaybookGetScript(w, args)
	case "playbook.saveScript":
		s.handlePlaybookSaveScript(w, args)
	case "playbook.deleteScript":
		s.handlePlaybookDeleteScript(w, args)
	case "playbook.aiGenerateScript":
		s.handlePlaybookAIGenerateScript(ctx, w, args)
	case "playbook.aiForkHookVariants":
		s.handlePlaybookAIForkHookVariants(ctx, w, args)
	case "playbook.syncScriptToProject":
		s.handlePlaybookSyncScriptToProject(w, args)
	case "playbook.listReviews":
		s.handlePlaybookListReviews(w, args)
	case "playbook.createReview":
		s.handlePlaybookCreateReview(w, args)
	case "playbook.aiRunReview":
		s.handlePlaybookAIRunReview(ctx, w, args)
	case "playbook.decideReview":
		s.handlePlaybookDecideReview(w, args)
	case "playbook.listPublications":
		s.handlePlaybookListPubs(w, args)
	case "playbook.bindPublication":
		s.handlePlaybookBindPub(w, args)
	case "playbook.syncChannelMetrics":
		s.handlePlaybookSyncChannelMetrics(w, args)
	case "playbook.importMetricsCSV":
		s.handlePlaybookImportMetricsCSV(w, args)
	case "playbook.aiAnalyzePublication":
		s.handlePlaybookAIAnalyzePub(ctx, w, args)
	case "playbook.promoteMother":
		s.handlePlaybookPromoteMother(w, args)
	case "playbook.getRules":
		s.handlePlaybookGetRules(w, args)
	case "playbook.updateRules":
		s.handlePlaybookUpdateRules(w, args)
	case "playbook.listAccounts":
		s.handlePlaybookListAccounts(w, args)
	case "playbook.saveAccount":
		s.handlePlaybookSaveAccount(w, args)
	case "playbook.deleteAccount":
		s.handlePlaybookDeleteAccount(w, args)
	case "playbook.analyzeAccount":
		s.handlePlaybookAnalyzeAccount(ctx, w, args)
	case "playbook.saveFinalScript":
		s.handlePlaybookSaveFinalScript(w, args)
	case "playbook.clearDraftScripts":
		s.handlePlaybookClearDraftScripts(w, args)
	case "playbook.archiveFailedScript":
		s.handlePlaybookArchiveFailedScript(w, args)
	case "asset.list":
		s.handleAssetList(w, args)
	case "asset.importLocal":
		s.handleAssetImportLocal(w, args)
	case "asset.update":
		s.handleAssetUpdate(w, args)
	case "asset.delete":
		s.handleAssetDelete(w, args)
	case "corpus.list":
		s.handleCorpusList(w, args)
	case "corpus.save":
		s.handleCorpusSave(w, args)
	case "corpus.importFromBreakdown":
		s.handleCorpusImportFromBreakdown(w, args)
	case "corpus.delete":
		s.handleCorpusDelete(w, args)
	case "trash.list":
		s.handleTrashList(w, args)
	case "trash.restore":
		s.handleTrashRestore(w, args)
	case "trash.purge":
		s.handleTrashPurge(w, args)
	case "trash.empty":
		s.handleTrashEmpty(w, args)
	case "citation.search":
		s.handleCitationSearch(w, args)
	case "agent.inbox":
		s.handleAgentInbox(w, args)
	case "agent.runs":
		s.handleAgentRuns(w, args)
	case "agent.extractFacts":
		s.handleAgentExtractFacts(ctx, w, args)
	case "agent.runSourcing":
		s.handleAgentRunSourcing(ctx, w, args)
	case "agent.runAutoScript":
		s.handleAgentRunAutoScript(ctx, w, args)
	case "agent.runCrossMigrate":
		s.handleAgentRunCrossMigrate(ctx, w, args)
	case "extension.ingestNetworkPayload":
		s.handleExtensionIngest(w, args)
	case "watcher.status":
		s.handleWatcherStatus(w, args)
	case "watcher.scanNow":
		s.handleWatcherScanNow(w, args)
	case "breakdown.list":
		s.handleBreakdownList(w, args)
	case "breakdown.get":
		s.handleBreakdownGet(w, args)
	case "breakdown.runFromText":
		s.handleBreakdownRunFromText(w, args)
	case "breakdown.runFromInput":
		s.handleBreakdownRunFromInput(w, args)
	case "breakdown.rewriteForProduct":
		s.handleBreakdownRewriteForProduct(w, args)
	case "breakdown.sendToCopy":
		s.handleBreakdownSendToCopy(w, args)
	case "breakdown.analyzeComments":
		s.handleBreakdownAnalyzeComments(w, args)
	case "breakdown.commentDesk":
		s.handleCommentDesk(w, args)
	case "breakdown.runBatch":
		s.handleBreakdownRunBatch(w, args)
	case "copy.state":
		s.handleCopyState(w, args)
	case "copy.setStep":
		s.handleCopySetStep(w, args)
	case "copy.scan":
		s.handleCopyScan(w, args)
	case "copy.applyFixes":
		s.handleCopyApplyFixes(w, args)
	case "copy.score":
		s.handleCopyScore(w, args)
	case "copy.optimize":
		s.handleCopyOptimize(w, args)
	case "discover.sync":
		writeOK(w, map[string]any{"fetched": 0, "inserted": 0, "updated": 0, "note": "已停止拉取预置素材，请在对标账号中选择要同步的账号。"})
	case "radar.importUrl":
		s.handleRadarImportUrl(w, args)
	case "radar.search":
		s.handleRadarSearch(w, args)
	case "analytics.importFileContent":
		s.handleAnalyticsImportFileContent(w, args)
	case "settings.copyMcpConfig":
		s.handleSettingsCopyMcpConfig(w, args)
	case "settings.saveAsrKey":
		s.handleSettingsSaveAsrKey(w, args)
	case "settings.saveYtdlpPath":
		s.handleSettingsSaveYtdlpPath(w, args)
	case "settings.testParser":
		s.handleSettingsTestParser(w, args)
	case "settings.testYoutube":
		s.handleSettingsTestYoutube(w, args)
	case "settings.updateStatus":
		s.handleSettingsUpdateStatus(w, args)
	case "settings.checkUpdate":
		s.handleSettingsCheckUpdate(w, args)
	case "settings.info":
		s.handleSettingsInfo(w)
	case "settings.catalog":
		s.handleCatalog(w)
	case "settings.saveDefaults":
		s.handleSaveDefaults(w, args)
	case "settings.saveCustomProviders":
		s.handleSaveCustomProviders(w, args)
	case "settings.saveProviderOverride":
		s.handleSaveProviderOverride(w, args)
	case "settings.discoverModels":
		s.handleDiscoverModels(w, args)
	case "settings.usageLedger":
		s.handleUsageLedger(w, args)
	case "settings.saveKey":
		s.handleSaveKey(w, args)
	case "settings.deleteKey":
		s.handleDeleteKey(w, args)
	case "settings.feishuInfo":
		writeOK(w, s.feishuConfig())
	case "settings.saveFeishu":
		s.handleSaveFeishu(w, args)
	case "settings.testFeishu":
		s.handleTestFeishu(w)
	case "settings.mcpInfo":
		writeOK(w, s.mcpInfo())
	case "settings.saveMcp":
		s.handleSaveMcp(w, args)
	case "settings.rotateMcpToken":
		s.handleRotateMcpToken(w)
	case "settings.deepseekTools":
		writeOK(w, s.deepseekInfo())
	case "settings.saveDeepseekTools":
		s.handleSaveDeepseek(w, args)
	case "settings.asrTools":
		writeOK(w, s.asrInfo())
	case "settings.saveAsrTools":
		s.handleSaveAsr(w, args)
	case "settings.resolverInfo":
		writeOK(w, s.resolverInfo())
	case "settings.saveResolver":
		s.handleSaveResolver(w, args)
	case "settings.saveResolverToken":
		s.handleSaveKey(w, args)
	case "settings.youtubeInfo":
		writeOK(w, map[string]any{
			"configured": s.Secrets.HasKey("youtube-api"),
			"maskedKey":  store.MaskKey(s.Secrets.KeyOf("youtube-api")),
		})
	case "settings.saveYoutubeKey":
		s.handleSaveYoutubeKey(w, args)
	case "settings.pickWorkspace":
		s.handleSettingsPickWorkspace(w, args)
	case "settings.openWorkspace":
		s.handleOpenWorkspace(w)
	case "accounts.list":
		s.handleAccountsList(w)
	case "accounts.create":
		s.handleAccountCreate(w, args)
	case "accounts.update":
		s.handleAccountUpdate(w, args)
	case "accounts.delete":
		s.handleAccountDelete(w, args)
	case "projects.list":
		s.handleProjectsList(w)
	case "projects.create":
		s.handleProjectCreate(w, args)
	case "projects.updateStage":
		s.handleProjectUpdateStage(w, args)
	case "projects.delete":
		s.handleProjectDelete(w, args)
	case "projects.openFolder":
		s.handleProjectOpenFolder(w, args)
	case "script.read":
		s.handleScriptRead(w, args)
	case "script.save":
		s.handleScriptSave(w, args)
	case "script.versions":
		s.handleScriptVersions(w, args)
	case "script.readVersion":
		s.handleScriptReadVersion(w, args)
	case "script.applyVersion":
		if len(argObject(args, 0)) != 0 {
			s.handleEditorial(ctx, w, method, args)
		} else {
			s.handleScriptApplyVersion(w, args)
		}
	case "analytics.platforms":
		writeOK(w, channelPlatforms)
	case "analytics.listChannels":
		channels, err := s.listChannels()
		if err != nil {
			s.writeErr(w, "ERR_DB", err.Error())
			return
		}
		writeOK(w, channels)
	case "analytics.upsertChannel":
		s.handleUpsertChannel(w, args)
	case "analytics.deleteChannel":
		s.handleDeleteChannel(w, args)
	case "analytics.listSnapshots":
		s.handleListSnapshots(w, args)
	case "analytics.recordSnapshot":
		s.handleRecordSnapshot(w, args)
	case "douyinTools.status":
		s.handleDouyinToolsStatus(w)
	case "douyinTools.parse":
		s.handleDouyinToolsParse(w, args)
	case "douyinTools.hot":
		s.handleDouyinToolsHot(w, args)
	case "douyinTools.search":
		s.handleDouyinToolsSearch(w, args)
	case "douyinTools.doctor":
		s.handleDouyinToolsDoctor(w)
	case "douyinTools.inspect":
		s.handleDouyinToolsInspect(w, args)
	case "douyinTools.user":
		s.handleDouyinToolsUser(w, args)
	case "douyinTools.login":
		s.handleDouyinToolsLogin(w, args)
	case "douyinTools.live":
		s.handleDouyinToolsLive(w, args)
	case "douyinTools.transcribe":
		s.handleDouyinToolsTranscribe(w, args)
	case "douyinTools.download":
		s.handleDouyinToolsDownload(w, args)
	case "system.overview":
		s.handleSystemOverview(w)
	case "system.doctor":
		s.handleSystemDoctor(w, args)
	case "system.setPlatform":
		s.handleSystemSetPlatform(w, args)
	case "system.saveSchedules":
		s.handleSystemSaveSchedules(w, args)
	case "analytics.overview":
		s.handleOverview(w, args)
	case "news.feeds":
		s.handleNewsFeeds(ctx, w)
	case "news.upsertFeed":
		s.handleNewsUpsertFeed(w, args)
	case "news.deleteFeed":
		s.handleNewsDeleteFeed(w, args)
	case "news.refresh":
		s.refreshFeeds(ctx, w, args, false)
	case "news.items":
		s.handleNewsItems(w, args)
	case "news.toggleBookmark":
		s.handleNewsToggleBookmark(w, args)
	case "news.sendToTopic":
		s.handleNewsSendToTopic(w, args)
	case "news.sendToShortCopy":
		s.handleNewsSendToShortCopy(w, args)
	case "materials.importLaowangba", "materials.localizeCovers":
		s.writeErr(w, "ERR_UNSUPPORTED", "已停用旧素材包导入，请在对标账号中添加你想采集的账号。")
	case "hotspot.sources":
		s.handleHotspotSources(w)
	case "hotspot.dailyBrief":
		s.handleHotspotDailyBrief(w, args)
	case "hotspot.briefInfo":
		s.handleHotspotBriefInfo(w, args)
	case "settings.saveHotspotBrief":
		s.handleSaveHotspotBrief(w, args)
	case "hotspot.digest":
		s.handleHotspotDigest(ctx, w, args)
	case "hotspot.shortlist":
		s.handleShortlistHotspot(ctx, w, args)
	case "hotspot.trace":
		s.handleHotspotTrace(ctx, w, args)
	case "hotspot.trends":
		s.handleHotspotTrends(ctx, w, args)
	case "hotspot.items":
		s.handleHotspotItems(w, args)
	case "hotspot.refresh":
		s.refreshFeeds(ctx, w, args, true)
	case "hotspot.setEnabled":
		s.handleHotspotSetEnabled(w, args)
	case "frameworks.handbook":
		s.handleFrameworksHandbook(w)
	case "workflow.get", "workflow.list", "workflow.read", "workflow.start", "workflow.claim", "workflow.submit", "workflow.decide", "workflow.control",
		"editorial.previewFeed", "editorial.importFeed", "editorial.sync", "editorial.compare", "editorial.reject", "editorial.view", "editorial.profile", "editorial.source", "editorial.topic", "editorial.method", "editorial.search", "editorial.schedule", "editorial.save",
		"script.saveCandidate", "script.finalize", "methods.list", "methods.get":
		s.handleEditorial(ctx, w, method, args)
	case "sop.get":
		s.handleSopGet(w, args)
	case "sop.update":
		s.handleSopUpdate(w, args)
	case "frameworks.list":
		s.handleFrameworksList(w, args)
	case "frameworks.get":
		s.handleFrameworkGet(w, args)
	case "frameworks.create":
		s.handleFrameworkCreate(w, args)
	case "frameworks.update":
		s.handleFrameworkUpdate(w, args)
	case "frameworks.duplicate":
		s.handleFrameworkDuplicate(w, args)
	case "frameworks.delete":
		s.handleFrameworkDelete(w, args)
	case "frameworks.fromBreakdown":
		s.handleFrameworkFromBreakdown(w, args)
	case "research.config":
		s.handleResearchConfig(w, args)
	case "research.saveConfig":
		s.handleResearchSaveConfig(w, args)
	case "research.search":
		s.handleResearchSearch(w, args)
	case "research.fetch":
		s.handleResearchFetch(w, args)
	case "research.saveToReferences":
		s.handleResearchSaveToReferences(w, args)
	case "publish.exportMaitian":
		s.handlePublishExportMaitian(w, args)
	case "publish.fixFaststart":
		s.handlePublishFixFaststart(w, args)
	case "reviews.generate":
		s.handleEpisodeReviewGenerate(w, args)
	case "reviews.list":
		s.handleEpisodeReviewList(w, args)
	case "reviews.update":
		s.handleEpisodeReviewUpdate(w, args)
	case "reviews.autoInfo":
		s.handleReviewsAutoInfo(w, args)
	case "settings.saveReviewsAuto":
		s.handleSaveReviewsAuto(w, args)
	case "frameworks.generate":
		s.handleFrameworkGenerate(w, args)
	case "frameworks.apply":
		s.handleFrameworkApply(w, args)
	case "benchmark.cancel":
		s.handleBenchmarkCancel(w, args)
	case "benchmark.matrix":
		s.handleBenchmarkMatrix(w, args)
	case "benchmark.compare":
		s.handleBenchmarkCompare(w, args)
	case "benchmark.comparisons":
		s.handleBenchmarkComparisons(w, args)
	case "radar.autoTranscript":
		s.handleRadarAutoTranscript(w, args)
	case "radar.list":
		s.handleRadarList(w, args)
	case "radar.get":
		s.handleRadarGet(w, args)
	case "radar.importCsv":
		s.handleRadarImportCsv(w, args)
	case "radar.importJson":
		s.handleRadarImportJson(w, args)
	case "radar.importText":
		s.handleRadarImportText(w, args)
	case "radar.importSearch":
		s.handleRadarImportSearch(w, args)
	case "radar.toggleStar":
		s.handleRadarToggleStar(w, args)
	case "radar.playbookDiagnose":
		s.handleRadarPlaybookDiagnose(w, args)
	case "radar.generateViralCopy":
		s.handleRadarGenerateViralCopy(w, args)
	case "discover.columns":
		s.handleDiscoverColumns(w)
	case "discover.duplicates":
		s.handleDiscoverDuplicates(w, args)
	case "discover.creatorWorks":
		s.handleDiscoverCreatorWorks(w, args)
	case "discover.list":
		s.handleDiscoverList(w, args)
	case "discover.setStatus":
		s.handleDiscoverSetStatus(w, args)
	case "discover.importResolved":
		s.handleDiscoverImportResolved(w, args)
	case "discover.exportCsv":
		s.handleDiscoverExportCsv(w, args)
	case "topics.collections":
		s.handleTopicsCollections(w)
	case "topics.createCollection":
		s.handleTopicsCreateCollection(w, args)
	case "topics.deleteCollection":
		s.handleTopicsDeleteCollection(w, args)
	case "topics.useTodayPick":
		s.handleUseTodayPick(w, args)
	case "topics.todayPicks":
		s.handleTopicsTodayPicks(w, args)
	case "topics.list":
		s.handleTopicsList(w, args)
	case "topics.assign":
		s.handleTopicsAssign(w, args)
	case "topics.remove":
		s.handleTopicsRemove(w, args)
	case "angles.list":
		s.handleAnglesList(w, args)
	case "angles.create":
		s.handleAnglesCreate(w, args)
	case "angles.update":
		s.handleAnglesUpdate(w, args)
	case "angles.delete":
		s.handleAnglesDelete(w, args)
	case "angles.createProject":
		s.handleAnglesCreateProject(w, args)
	case "creators.setHidden":
		s.handleCreatorsSetHidden(w, args)
	case "creators.setMeta":
		s.handleCreatorsSetMeta(w, args)
	case "creators.list":
		s.handleCreatorsList(w, args)
	case "creators.capabilities":
		s.handleCreatorsCapabilities(w)
	case "creators.detail":
		s.handleCreatorsDetail(w, args)
	case "creators.addManual":
		s.handleCreatorsAddManual(w, args)
	case "creators.delete":
		s.handleCreatorsDelete(w, args)
	case "creators.importWorksCsv":
		s.handleCreatorsImportWorksCsv(w, args)
	case "publish.themes":
		s.handlePublishThemes(w)
	case "publish.wechatInfo", "settings.wechatInfo":
		s.handleWechatInfo(w)
	case "publish.saveWechatConfig", "settings.saveWechatConfig":
		s.handleSaveWechatConfig(w, args)
	case "publish.render":
		s.handleWechatRender(w, args)
	case "publish.exportHtml":
		s.handleWechatExportHtml(w, args)
	case "publish.pushDraft":
		s.handleWechatPushDraft(w, args)
	case "publish.platforms":
		s.handlePublishPlatforms(w)
	case "publish.prepareVideo":
		s.handlePublishPrepareVideo(w, args)
	case "publish.exportPlatform":
		s.handlePublishExportPlatform(w, args)
	case "publish.records":
		s.handlePublishRecords(w, args)
	case "publish.createRecord":
		s.handlePublishCreateRecord(w, args)
	case "publish.updateRecord":
		s.handlePublishUpdateRecord(w, args)
	case "publish.confirm":
		s.handlePublishConfirm(w, args)
	case "publish.suggestTitles":
		s.handlePublishSuggestTitles(w, args)
	case "publish.appendReviewRules":
		s.handleAppendReviewRules(w, args)
	case "publish.analyze":
		s.handlePublishAnalyze(w, args)
	case "cards.list":
		s.handleCardsList(w, args)
	case "cards.get":
		s.handleCardsGet(w, args)
	case "cards.create":
		s.handleCardsCreate(w, args)
	case "cards.update":
		s.handleCardsUpdate(w, args)
	case "cards.delete":
		s.handleCardsDelete(w, args)
	case "cards.preview":
		s.handleCardsPreview(w, args)
	case "cards.exportPng":
		s.handleCardsExportPng(w, args)
	case "cards.exportMarkdown":
		s.handleCardsExportMarkdown(w, args)
	case "cards.generate":
		s.handleCardsGenerate(w, args)
	case "media.list":
		s.handleMediaList(w, args)
	case "media.import":
		s.handleMediaImport(w, args)
	case "media.transcribe":
		s.handleMediaTranscribe(w, args)
	case "media.abortTranscribe":
		s.handleMediaAbortTranscribe(w, args)
	case "media.saveSubtitles":
		s.handleMediaSaveSubtitles(w, args)
	case "media.readSrt":
		s.handleMediaReadSrt(w, args)
	case "media.exportSrt":
		s.handleMediaExportSrt(w, args)
	case "media.readImage":
		s.handleMediaReadImage(w, args)
	case "media.setCover":
		s.handleMediaSetCover(w, args)
	case "media.suggestCoverPrompt":
		s.handleMediaSuggestCoverPrompt(w, args)
	case "media.generateCover":
		s.handleMediaGenerateCover(w, args)
	case "media.readPlan":
		s.handleMediaReadPlan(w, args)
	case "media.savePlan":
		s.handleMediaSavePlan(w, args)
	case "media.toolsStatus":
		s.handleMediaToolsStatus(w)
	case "media.refreshTools":
		s.handleMediaRefreshTools(w)
	case "media.openPath":
		s.handleMediaOpenPath(w, args)
	case "timeline.get":
		s.handleTimelineGet(w, args)
	case "timeline.save":
		s.handleTimelineSave(w, args)
	case "timeline.setSource":
		s.handleTimelineSetSource(w, args)
	case "timeline.autoClean":
		s.handleTimelineAutoClean(w, args)
	case "timeline.setCueEnabled":
		s.handleTimelineSetCueEnabled(w, args)
	case "timeline.deleteCue":
		s.handleTimelineDeleteCue(w, args)
	case "timeline.removeCueText":
		s.handleTimelineRemoveCueText(w, args)
	case "timeline.deliveries":
		s.handleTimelineDeliveries(w, args)
	case "timeline.openDelivery":
		s.handleTimelineOpenDelivery(w, args)
	case "timeline.exportSrt":
		s.handleTimelineExportSrt(w, args)
	case "timeline.presets":
		s.handleTimelinePresets(w, args)
	case "timeline.render":
		s.handleTimelineRender(w, args)
	case "timeline.renderStatus":
		s.handleTimelineRenderStatus(w, args)
	case "timeline.cancelRender":
		s.handleTimelineCancelRender(w, args)
	case "writing.variants":
		s.handleWritingVariants(w, args)
	case "writing.abort":
		s.handleWritingAbort(w, args)
	case "writing.deaiScan":
		s.handleWritingDeaiScan(w, args)
	case "writing.deaiRewrite":
		s.handleWritingDeaiRewrite(w, args)
	case "writing.prepDocs":
		s.handleWritingPrepDocs(w, args)
	case "writing.readPrepDocs":
		s.handleWritingReadPrepDocs(w, args)
	case "deconstruct.run":
		s.handleDeconstructRun(w, args)
	case "deconstruct.extractAngles":
		s.handleDeconstructExtractAngles(w, args)
	case "resolver.parse":
		s.handleResolverParse(w, args)
	case "resolver.resolve":
		s.handleResolverResolveWithCDP(w, args)
	case "resolver.resolveCreator":
		s.handleResolverResolveCreator(w, args)
	case "settings.testProvider":
		s.handleTestProvider(w, args)
	case "settings.startProviderOAuth":
		s.handleStartProviderOAuth(w, args)
	case "settings.importCodexLogin":
		s.handleImportCodexLogin(w, args)
	case "settings.submitProviderOAuthInput":
		s.handleSubmitProviderOAuthInput(w, args)
	case "settings.logoutProvider":
		s.handleLogoutProvider(w, args)
	case "news.searchHot":
		s.handleNewsSearchHot(w, args)
	case "analytics.diagnose":
		s.handleAnalyticsDiagnose(w, args)
	case "analytics.connectWechat":
		s.handleConnectWechat(w, args)
	case "analytics.syncOfficial":
		s.handleAnalyticsSyncOfficial(w, args)
	case "analytics.inspectProfile":
		s.handleAnalyticsInspectProfile(w, args)
	case "creators.addFromUrl":
		s.handleCreatorsAddFromUrl(w, args)
	case "creators.syncWorks":
		s.handleCreatorsSyncWorks(w, args)
	case "analytics.listWorks":
		s.handleAnalyticsListWorks(w, args)
	case "analytics.exportWorksJson":
		s.handleAnalyticsExportWorksJson(w, args)
	case "analytics.researchOverview":
		s.handleAnalyticsResearchOverview(w)
	case "analytics.workSnapshots":
		s.handleAnalyticsWorkSnapshots(w, args)
	case "analytics.platformDoctor":
		s.handlePlatformDoctor(w, args)
	case "analytics.syncAll":
		s.handleSyncAll(w, args)
	case "portal.bridgeInfo":
		s.handleBridgeInfo(w)
	case "portal.open":
		s.handlePortalOpen(w, args)
	case "portal.sessionStatus":
		s.handlePortalSessionStatus(w)
	case "portal.collect":
		s.handlePortalCollect(w, args)
	case "sources.list":
		s.handleSourcesList(w, args)
	case "sources.test":
		s.handleSourcesTest(w, args)
	case "jobs.create":
		s.handleJobsCreate(w, args)
	case "jobs.get":
		s.handleJobsGet(w, args)
	case "jobs.list":
		s.handleJobsList(w, args)
	case "jobs.cancel":
		s.handleJobsCancel(w, args)
	case "jobs.retry":
		s.handleJobsRetry(w, args)
	case "jobs.resume":
		s.handleJobsResume(w, args)
	default:
		s.unsupported(w, method)
	}
}
