package editorial

import "strings"

type Change struct {
	Before string `json:"before"`
	After  string `json:"after"`
}
type Comparison struct {
	RevisionKey string   `json:"revisionKey"`
	Base        string   `json:"base"`
	Changes     []Change `json:"changes"`
}

func changes(before, after string) []Change {
	a, b := strings.SplitAfter(before, "\n"), strings.SplitAfter(after, "\n")
	if len(a)*len(b) > 1000000 {
		return []Change{{before, after}}
	}
	size := len(b) + 1
	lcs := make([]int, (len(a)+1)*size)
	for i := len(a) - 1; i >= 0; i-- {
		for j := len(b) - 1; j >= 0; j-- {
			p := i*size + j
			if a[i] == b[j] {
				lcs[p] = 1 + lcs[p+1+size]
			} else {
				lcs[p] = max(lcs[p+1], lcs[p+size])
			}
		}
	}
	result := []Change{}
	for i, j := 0, 0; i < len(a) || j < len(b); {
		if i < len(a) && j < len(b) && a[i] == b[j] {
			result = append(result, Change{a[i], b[j]})
			i++
			j++
			continue
		}
		left, right := i, j
		for i < len(a) || j < len(b) {
			if i < len(a) && j < len(b) && a[i] == b[j] {
				break
			}
			p := i*size + j
			if j == len(b) || i < len(a) && lcs[p+size] >= lcs[p+1] {
				i++
			} else {
				j++
			}
		}
		for left < i || right < j {
			var c Change
			if left < i {
				c.Before = a[left]
				left++
			}
			if right < j {
				c.After = b[right]
				right++
			}
			result = append(result, c)
		}
	}
	return result
}
func (s *Service) Compare(in Input) (Comparison, error) {
	t, err := s.load(in.TrackID)
	if err != nil {
		return Comparison{}, err
	}
	if t.project(in.ProjectID) == nil {
		return Comparison{}, conflict
	}
	m, err := s.Projects.Manuscript(in.ProjectID)
	if err != nil {
		return Comparison{}, err
	}
	v, err := s.Projects.Version(in.ProjectID, in.Text)
	if err != nil {
		return Comparison{}, err
	}
	return Comparison{hash(v), m.Revision, changes(m.Text, v)}, nil
}
