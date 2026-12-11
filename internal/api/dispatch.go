package api

// RPC 方法分发总表（方法名 -> 处理函数）。新增域接口时在此登记。
import (
	"encoding/json"
	"net/http"

	"mediadesk-go/internal/store"
)

// ---------- dispatch ----------

func (s *Server) dispatch(w http.ResponseWriter, method string, args []json.RawMessage) {
	switch method {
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
		s.handleDiscoverSync(w, args)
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
		s.handleScriptApplyVersion(w, args)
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
	case "analytics.overview":
		s.handleOverview(w, args)
	case "news.feeds":
		s.handleNewsFeeds(w)
	case "news.upsertFeed":
		s.handleNewsUpsertFeed(w, args)
	case "news.deleteFeed":
		s.handleNewsDeleteFeed(w, args)
	case "news.refresh":
		s.handleNewsRefresh(w, args)
	case "news.items":
		s.handleNewsItems(w, args)
	case "news.toggleBookmark":
		s.handleNewsToggleBookmark(w, args)
	case "news.sendToTopic":
		s.handleNewsSendToTopic(w, args)
	case "news.sendToShortCopy":
		s.handleNewsSendToShortCopy(w, args)
	case "materials.importLaowangba":
		s.handleMaterialsImportLaowangba(w, args)
	case "materials.status":
		s.handleMaterialsStatus(w, args)
	case "materials.localizeCovers":
		s.handleMaterialsLocalizeCovers(w, args)
	case "hotspot.sources":
		s.handleHotspotSources(w)
	case "hotspot.items":
		s.handleHotspotItems(w, args)
	case "hotspot.refresh":
		s.handleHotspotRefresh(w, args)
	case "hotspot.setEnabled":
		s.handleHotspotSetEnabled(w, args)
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
	case "frameworks.generate":
		s.handleFrameworkGenerate(w, args)
	case "benchmark.matrix":
		s.handleBenchmarkMatrix(w, args)
	case "benchmark.compare":
		s.handleBenchmarkCompare(w, args)
	case "benchmark.comparisons":
		s.handleBenchmarkComparisons(w, args)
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
	case "discover.columns":
		s.handleDiscoverColumns(w)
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
	case "creators.list":
		s.handleCreatorsList(w, args)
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
	case "media.plan":
		s.writeErr(w, "ERR_UNSUPPORTED", "AI 剪辑计划按当前优先级暂缓开发。")
	case "media.readPlan":
		s.handleMediaReadPlan(w, args)
	case "media.savePlan":
		s.handleMediaSavePlan(w, args)
	case "media.exportJianying":
		s.handleMediaExportJianying(w, args)
	case "media.toolsStatus":
		s.handleMediaToolsStatus(w)
	case "media.refreshTools":
		s.handleMediaRefreshTools(w)
	case "media.pickJianyingRoot":
		s.handleMediaPickJianyingRoot(w, args)
	case "media.clearJianyingRoot":
		s.handleMediaClearJianyingRoot(w)
	case "media.openPath":
		s.handleMediaOpenPath(w, args)
	case "copilot.startSession":
		s.handleCopilotStartSession(w, args)
	case "copilot.sessions":
		s.handleCopilotSessions(w, args)
	case "copilot.history":
		s.handleCopilotHistory(w, args)
	case "copilot.send":
		s.handleCopilotSend(w, args)
	case "copilot.abort":
		s.handleCopilotAbort(w, args)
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
	case "analytics.syncOfficial":
		s.handleAnalyticsSyncOfficial(w, args)
	case "analytics.inspectProfile":
		s.handleAnalyticsInspectProfile(w, args)
	case "analytics.oauthConnect":
		s.writeErr(w, "ERR_UNSUPPORTED", "渠道 OAuth 将在发布里程碑接入；当前可用采集与官方同步（公众号/YouTube/B站公开资料）。")
	case "creators.addFromUrl":
		s.handleCreatorsAddFromUrl(w, args)
	case "creators.syncWorks":
		s.handleCreatorsSyncWorks(w, args)
	case "analytics.listWorks":
		s.handleAnalyticsListWorks(w, args)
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
	default:
		s.unsupported(w, method)
	}
}
