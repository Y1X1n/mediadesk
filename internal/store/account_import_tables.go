package store

// Only stable public links travel with history. Thumbnail signatures, browser state and session parameters stay behind.
func publicLink(column string) string {
	return `CASE WHEN ` + column + ` LIKE 'https://%' AND instr(substr(` + column + `,9,instr(substr(` + column + `,9)||'/','/')-1),'@')=0
	THEN rtrim(substr(` + column + `,1,min(instr(` + column + `||'?','?'),instr(` + column + `||'#','#'))-1)) END`
}

const stableExtra = `(SELECT json_group_object(key,value) FROM json_each(s.extra_json)
	WHERE (key IN ('author','authorUid','desc') AND type='text')
	OR (key='durationSec' AND type IN ('real','integer')))`

func accountTables() []accountTable {
	const byID = "s.id=d.id"
	const flags = `(EXISTS (SELECT 1 FROM legacy.tracked_creators c WHERE (s.key='` + CreatorSelectedKey + `'||c.id OR s.key='` + CreatorHiddenKey + `'||c.id)
			AND NOT EXISTS (SELECT 1 FROM main.tracked_creators d WHERE d.id=c.id))
		OR EXISTS (SELECT 1 FROM legacy.creator_works w WHERE s.key='benchmark.hidden.work.'||w.id
			AND NOT EXISTS (SELECT 1 FROM main.creator_works d WHERE d.id=w.id)))`
	return []accountTable{
		{
			name: "settings", key: "s.key=d.key", scope: flags,
			columns: "key,value_json,updated_at", selectList: "s.key,'true',s.updated_at",
		},
		{
			name: "channel_accounts", key: byID,
			columns: `id,platform,handle_name,platform_uid,profile_url,followers,total_reads,total_plays,
			last_synced_at,created_at,updated_at,auth_mode,total_likes`,
			selectList: `id,platform,handle_name,platform_uid,` + publicLink("profile_url") + `,followers,total_reads,total_plays,
			last_synced_at,created_at,updated_at,CASE WHEN auth_mode='portal_manual' THEN 'portal_manual' ELSE 'manual' END,total_likes`,
			conflict: `s.platform!=d.platform OR s.platform_uid IS NOT d.platform_uid OR
			(coalesce(s.platform_uid,'')='' AND s.handle_name!=d.handle_name)`,
		},
		{
			name: "tracked_creators", key: byID,
			columns: `id,platform,uid,name,profile_url,ip_location,bio,tags_json,followers,total_likes,total_works,
			last_synced_at,created_at,updated_at,category,starred`,
			selectList: `id,platform,uid,name,` + publicLink("profile_url") + `,ip_location,bio,tags_json,followers,total_likes,total_works,
			last_synced_at,created_at,updated_at,category,starred`,
			conflict: `s.platform!=d.platform OR s.uid IS NOT d.uid OR (coalesce(s.uid,'')='' AND s.name!=d.name)`,
		},
		{
			name: "channel_works", key: byID,
			columns: `id,channel_account_id,platform_item_id,title,url,published_at,views,likes,collects,shares,comments,
			extra_json,collected_at,active,created_at,updated_at,source_id,field_provenance,missing_fields`,
			selectList: `id,channel_account_id,platform_item_id,title,` + publicLink("url") + `,published_at,views,likes,collects,shares,comments,
			` + stableExtra + `,collected_at,active,created_at,updated_at,source_id,field_provenance,missing_fields`,
			conflict: `s.channel_account_id!=d.channel_account_id OR s.platform_item_id IS NOT d.platform_item_id`,
		},
		{
			name: "creator_works", key: byID,
			columns: `id,creator_id,platform_item_id,title,url,published_at,duration_sec,views,likes,collects,shares,comments,
			transcript,created_at,updated_at,source_id,collected_at,field_provenance,missing_fields`,
			selectList: `id,creator_id,platform_item_id,title,` + publicLink("url") + `,published_at,duration_sec,views,likes,collects,shares,comments,
			transcript,created_at,updated_at,source_id,collected_at,field_provenance,missing_fields`,
			conflict: `s.creator_id!=d.creator_id OR s.platform_item_id IS NOT d.platform_item_id`,
		},
		{
			name: "channel_daily_snapshots", key: byID,
			columns:  "id,channel_account_id,stat_date,followers,new_followers,reads,plays,created_at",
			conflict: `s.channel_account_id!=d.channel_account_id OR s.stat_date!=d.stat_date`,
		},
		{
			name: "work_metric_snapshots", key: "s.channel_account_id=d.channel_account_id AND s.stat_date=d.stat_date AND s.platform_item_id=d.platform_item_id",
			columns:    "channel_account_id,platform_item_id,stat_date,views,likes,collects,shares,comments,extra_json,collected_at",
			selectList: `channel_account_id,platform_item_id,stat_date,views,likes,collects,shares,comments,` + stableExtra + `,collected_at`,
		},
		{
			name: "followers_daily", key: "s.channel_account_id=d.channel_account_id AND s.day=d.day",
			columns: "channel_account_id,day,total,gain,loss,source,collected_at",
		},
		{
			name: "channel_collection_state", key: "s.channel_account_id=d.channel_account_id",
			columns:    "channel_account_id,synced_at,count,error,followers",
			selectList: `channel_account_id,synced_at,count,CASE WHEN error='' THEN '' ELSE '上次采集未完成，请复核账号作品列表' END,followers`,
		},
	}
}
