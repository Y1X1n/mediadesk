package editorial

import (
	"mediadesk-go/internal/ai"
	"mediadesk-go/internal/workflow"
)

type Profile struct {
	AllowMCP  bool     `json:"allowMcp"`
	ID        string   `json:"id"`
	Name      string   `json:"name"`
	Business  string   `json:"business"`
	Facts     string   `json:"facts"`
	Keywords  string   `json:"keywords"`
	Platforms []string `json:"platforms"`
	Accounts  []string `json:"accounts"`
	Hours     int      `json:"hours"`
}
type Schedule struct {
	AutoRun         bool   `json:"autoRun,omitempty"`
	RunID           string `json:"runId,omitempty"`
	RefreshComments bool   `json:"refreshComments,omitempty"`
	Refresh         bool   `json:"refresh"`
	Enabled         bool   `json:"enabled"`
	Clock           string `json:"clock"`
	Zone            string `json:"zone"`
	Executor        string `json:"executor"`
	Proof           string `json:"proof"`
	Limit           int    `json:"limit"`
	CatchUp         bool   `json:"catchUp"`
	Day             string `json:"day"`
	Status          string `json:"status"`
}
type Source struct {
	Summary      string `json:"summary,omitempty"`
	ObservedOnly bool   `json:"observedOnly,omitempty"`
	TextOrigin   string `json:"textOrigin,omitempty"`
	AccountID    string `json:"accountId,omitempty"`
	CollectedAt  string `json:"collectedAt,omitempty"`
	Views        *int64 `json:"views,omitempty"`
	Likes        *int64 `json:"likes,omitempty"`
	Comments     *int64 `json:"comments,omitempty"`
	Shares       *int64 `json:"shares,omitempty"`
	ID           string `json:"id"`
	Kind         string `json:"kind"`
	Title        string `json:"title"`
	Text         string `json:"text"`
	Platform     string `json:"platform"`
	URL          string `json:"url"`
	Author       string `json:"author"`
	Date         string `json:"date"`
	Metric       string `json:"metric"`
	Approved     bool   `json:"approved"`
}
type Topic struct {
	Brief     *Brief   `json:"brief,omitempty"`
	ID        string   `json:"id"`
	Title     string   `json:"title"`
	Angle     string   `json:"angle"`
	Reason    string   `json:"reason"`
	Business  string   `json:"business"`
	Sources   []string `json:"sources"`
	Report    string   `json:"report"`
	ProjectID string   `json:"projectId"`
	Saved     bool     `json:"saved"`
	CreatedAt string   `json:"createdAt"`
	Alternate string   `json:"alternate"`
}
type Quote struct {
	ID   string `json:"id"`
	Text string `json:"text"`
}
type Part struct {
	Approach string   `json:"approach,omitempty"`
	Speaker  string   `json:"speaker,omitempty"`
	Answer   string   `json:"answer,omitempty"`
	Basis    string   `json:"basis,omitempty"`
	Turn     string   `json:"turn,omitempty"`
	Title    string   `json:"title"`
	Detail   string   `json:"detail"`
	Sources  []string `json:"sources"`
}
type Output struct {
	Listening  *Listening  `json:"listening,omitempty"`
	Question   string      `json:"question,omitempty"`
	Checks     []string    `json:"checks,omitempty"`
	Study      *StudyNotes `json:"study,omitempty"`
	Points     []string    `json:"points,omitempty"`
	Audit      *Audit      `json:"audit,omitempty"`
	Selection  *Selection  `json:"selection,omitempty"`
	Uses       []MethodUse `json:"uses,omitempty"`
	Findings   []Finding   `json:"findings,omitempty"`
	Review     *Review     `json:"review,omitempty"`
	SkipReason string      `json:"skipReason,omitempty"`
	Fit        string      `json:"fit,omitempty"`
	Avoid      string      `json:"avoid,omitempty"`
	Title      string      `json:"title,omitempty"`
	Text       string      `json:"text,omitempty"`
	Check      string      `json:"check,omitempty"`
	Ideas      []Part      `json:"ideas,omitempty"`
	Choice     int         `json:"choice"`
	Parts      []Part      `json:"parts,omitempty"`
	Topics     []Topic     `json:"topics,omitempty"`
	Quotes     []Quote     `json:"quotes,omitempty"`
}
type Method struct {
	Layers     *MethodLayers `json:"layers,omitempty"`
	Study      *StudyNotes   `json:"study,omitempty"`
	Review     string        `json:"review,omitempty"`
	ConflictID string        `json:"conflictId,omitempty"`
	ReviewedAt string        `json:"reviewedAt,omitempty"`
	Fit        string        `json:"fit,omitempty"`
	Avoid      string        `json:"avoid,omitempty"`
	FromMethod string        `json:"fromMethod,omitempty"`
	ID         string        `json:"id"`
	Title      string        `json:"title"`
	Text       string        `json:"text"`
	Quotes     []Quote       `json:"quotes"`
	Enabled    bool          `json:"enabled"`
	Version    int           `json:"version"`
	RunID      string        `json:"runId"`
	History    []string      `json:"history,omitempty"`
}
type Entry struct {
	At       string `json:"at"`
	StepID   string `json:"stepId"`
	State    string `json:"state"`
	Executor string `json:"executor"`
	Note     string `json:"note"`
	Usage    string `json:"usage,omitempty"`
}
type Run struct {
	ResearchIDs     []string `json:"researchIds,omitempty"`
	AutoAuthor      bool     `json:"autoAuthor,omitempty"`
	AutoRun         bool     `json:"autoRun,omitempty"`
	library         *Catalog
	ScriptStatus    string              `json:"scriptStatus,omitempty"`
	MatchChoices    []Method            `json:"matchChoices,omitempty"`
	Snapshot        map[string]Source   `json:"snapshot,omitempty"`
	Baselines       []ResearchAccount   `json:"baselines,omitempty"`
	CallLimit       int                 `json:"callLimit,omitempty"`
	Batches         []Output            `json:"batches,omitempty"`
	ManualNotes     map[string]Output   `json:"manualNotes,omitempty"`
	RefreshComments bool                `json:"refreshComments,omitempty"`
	Author          string              `json:"author,omitempty"`
	Reviewer        string              `json:"reviewer,omitempty"`
	Returns         []Return            `json:"returns,omitempty"`
	Matching        *MatchScope         `json:"matching,omitempty"`
	Practice        map[string]Practice `json:"practice,omitempty"`
	Commission      *Commission         `json:"commission,omitempty"`
	Guides          map[string][]Guide  `json:"guides,omitempty"`
	LearnedID       string              `json:"learnedId,omitempty"`
	Collecting      bool                `json:"collecting"`
	Disposition     string              `json:"disposition"`

	ID        string            `json:"id"`
	Flow      workflow.Flow     `json:"flow"`
	Index     int               `json:"index"`
	StepID    string            `json:"stepId"`
	State     string            `json:"state"`
	Revision  int               `json:"revision"`
	Executor  string            `json:"executor"`
	Stop      string            `json:"stop"`
	Request   string            `json:"request"`
	TopicID   string            `json:"topicId"`
	ProjectID string            `json:"projectId"`
	ParentID  string            `json:"parentId"`
	Sources   []string          `json:"sources"`
	Works     []string          `json:"works"`
	Methods   []Method          `json:"methods"`
	Outputs   map[string]Output `json:"outputs"`
	Actions   []string          `json:"actions"`
	Issues    []string          `json:"issues"`
	Log       []Entry           `json:"log"`
	CreatedAt string            `json:"createdAt"`
	UpdatedAt string            `json:"updatedAt"`
	Until     string            `json:"until,omitempty"`
	Candidate string            `json:"candidate,omitempty"`
	Base      string            `json:"base,omitempty"`
	Start     int               `json:"start"`
	End       int               `json:"end"`
	Proof     string            `json:"proof,omitempty"`
	Hashes    map[string]string `json:"hashes"`
	Profile   Profile           `json:"profile"`
}
type Track struct {
	library     *Catalog
	Transcripts map[string]WorkText `json:"transcripts,omitempty"`
	pending     *PreparedProject
	shared      []Method
	Picks       map[string][]string `json:"picks,omitempty"`
	BookOff     bool                `json:"bookOff,omitempty"`
	Profile     Profile             `json:"profile"`
	Revision    int                 `json:"revision"`
	Schedule    Schedule            `json:"schedule"`
	Materials   []Source            `json:"materials"`
	Topics      []Topic             `json:"topics"`
	Methods     []Method            `json:"methods"`
	Runs        []*Run              `json:"runs"`
	Final       map[string]string   `json:"final"`
	Leases      map[string]string   `json:"leases,omitempty"`
}
type Summary struct {
	ID   string `json:"id"`
	Name string `json:"name"`
}
type Desk struct {
	Collection      *Collection            `json:"collection,omitempty"`
	Agents          []string               `json:"agents"`
	Isolation       Isolation              `json:"isolation"`
	SampleCount     int                    `json:"sampleCount"`
	SelectedCount   int                    `json:"selectedCount"`
	TranscriptCount int                    `json:"transcriptCount"`
	SharedCount     int                    `json:"sharedCount"`
	Research        *Research              `json:"research,omitempty"`
	Catalog         Catalog                `json:"catalog,omitempty"`
	Tracks          []Summary              `json:"tracks"`
	Track           *Track                 `json:"track"`
	Accounts        []Summary              `json:"accounts"`
	Sources         []Source               `json:"sources"`
	Coverage        map[string]string      `json:"coverage"`
	Flows           []workflow.Flow        `json:"flows"`
	Target          *ai.UtilityDestination `json:"target"`
	MCP             bool                   `json:"mcp"`
}
type Input struct {
	ResearchIDs     []string `json:"researchIds,omitempty"`
	SyncIDs         []string `json:"syncIds,omitempty"`
	internalStep    bool
	AutoRun         bool                `json:"autoRun,omitempty"`
	IncludePatterns bool                `json:"includePatterns,omitempty"`
	IncludeShared   bool                `json:"includeShared,omitempty"`
	CallLimit       int                 `json:"callLimit,omitempty"`
	FocusSources    []string            `json:"focusSources,omitempty"`
	RefreshComments bool                `json:"refreshComments,omitempty"`
	Reviewer        string              `json:"reviewer,omitempty"`
	AutoMatch       *bool               `json:"autoMatch,omitempty"`
	ConfirmedFacts  string              `json:"confirmedFacts,omitempty"`
	Brief           *Brief              `json:"brief,omitempty"`
	Guides          map[string][]string `json:"guides,omitempty"`
	BookOff         *bool               `json:"bookOff,omitempty"`
	Refresh         bool                `json:"refresh"`
	Skip            []int               `json:"skip"`

	RequestID   string   `json:"requestId"`
	TrackID     string   `json:"trackId"`
	Revision    int      `json:"revision"`
	RunID       string   `json:"runId"`
	StepID      string   `json:"stepId"`
	LeaseID     string   `json:"leaseId"`
	FlowID      string   `json:"flowId"`
	Executor    string   `json:"executor"`
	Stop        string   `json:"stop"`
	Action      string   `json:"action"`
	TopicID     string   `json:"topicId"`
	ProjectID   string   `json:"projectId"`
	MethodID    string   `json:"methodId"`
	SourceID    string   `json:"sourceId"`
	Kind        string   `json:"kind"`
	Title       string   `json:"title"`
	Text        string   `json:"text"`
	Content     string   `json:"content"`
	Base        string   `json:"base"`
	RevisionKey string   `json:"revisionKey"`
	Proof       string   `json:"proof"`
	Usage       string   `json:"usage"`
	Start       int      `json:"start"`
	End         int      `json:"end"`
	Choice      int      `json:"choice"`
	Works       []string `json:"works"`
	Methods     []string `json:"methods"`
	Profile     Profile  `json:"profile"`
	Schedule    Schedule `json:"schedule"`
	Source      Source   `json:"source"`
	Output      Output   `json:"output"`
	Confirmed   bool     `json:"confirmed"`
}
type Result struct {
	Imported  int      `json:"imported,omitempty"`
	SyncID    string   `json:"syncId,omitempty"`
	LearnedID string   `json:"learnedId,omitempty"`
	TrackID   string   `json:"trackId"`
	RunID     string   `json:"runId,omitempty"`
	ProjectID string   `json:"projectId,omitempty"`
	TopicID   string   `json:"topicId,omitempty"`
	LeaseID   string   `json:"leaseId,omitempty"`
	State     string   `json:"state"`
	Revision  int      `json:"revision"`
	StepID    string   `json:"stepId,omitempty"`
	Actions   []string `json:"actions"`
	Issues    []string `json:"issues"`
	Candidate string   `json:"candidate,omitempty"`
}
