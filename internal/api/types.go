package api

// DTO 类型定义（accounts/channels/projects 共用）:
import ()

type Account struct {
	ID           string   `json:"id"`
	Slug         string   `json:"slug"`
	Name         string   `json:"name"`
	Mode         string   `json:"mode"`
	RoleDesc     string   `json:"roleDesc"`
	Audience     string   `json:"audience"`
	ToneStyle    string   `json:"toneStyle"`
	Catchphrases []string `json:"catchphrases"`
	TabooWords   []string `json:"tabooWords"`
	LearnedNotes string   `json:"learnedNotes"`
	CreatedAt    string   `json:"createdAt"`
	UpdatedAt    string   `json:"updatedAt"`
}

type Channel struct {
	ID             string  `json:"id"`
	AccountID      *string `json:"accountId"`
	Platform       string  `json:"platform"`
	HandleName     string  `json:"handleName"`
	PlatformUID    *string `json:"platformUid"`
	ProfileURL     *string `json:"profileUrl"`
	AvatarURL      *string `json:"avatarUrl"`
	AuthMode       string  `json:"authMode"`
	OAuthExpiresAt *string `json:"oauthExpiresAt"`
	Followers      *int64  `json:"followers"`
	TotalReads     *int64  `json:"totalReads"`
	TotalPlays     *int64  `json:"totalPlays"`
	TotalLikes     *int64  `json:"totalLikes"`
	Diagnosis      any     `json:"diagnosis"`
	LastSyncedAt   *string `json:"lastSyncedAt"`
	WorksCount     int     `json:"worksCount"`
	CreatedAt      string  `json:"createdAt"`
	UpdatedAt      string  `json:"updatedAt"`
}

type Snapshot struct {
	ID               string `json:"id"`
	ChannelAccountID string `json:"channelAccountId"`
	StatDate         string `json:"statDate"`
	Followers        *int64 `json:"followers"`
	NewFollowers     *int64 `json:"newFollowers"`
	Reads            *int64 `json:"reads"`
	Plays            *int64 `json:"plays"`
	CreatedAt        string `json:"createdAt"`
}

type Project struct {
	ID              string         `json:"id"`
	AccountID       *string        `json:"accountId"`
	Title           string         `json:"title"`
	Stage           string         `json:"stage"`
	Goal            string         `json:"goal"`
	FolderRelPath   string         `json:"folderRelPath"`
	SourceRefID     *string        `json:"sourceRefId"`
	SourceAngleID   *string        `json:"sourceAngleId"`
	Tags            []string       `json:"tags"`
	ScriptUpdatedAt *string        `json:"scriptUpdatedAt"`
	CharCount       int            `json:"charCount"`
	FrameworkID     *string        `json:"frameworkId"`
	FactInputs      map[string]any `json:"factInputs"`
	CreatedAt       string         `json:"createdAt"`
	UpdatedAt       string         `json:"updatedAt"`
}

var channelPlatforms = []map[string]string{
	{"id": "wechat", "label": "公众号"},
	{"id": "xiaohongshu", "label": "小红书"},
	{"id": "douyin", "label": "抖音"},
	{"id": "channels", "label": "视频号"},
	{"id": "bilibili", "label": "B站"},
	{"id": "youtube", "label": "YouTube"},
	{"id": "x", "label": "X"},
}
