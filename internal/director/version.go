package director

import (
	"crypto/sha256"
	"encoding/json"
	"fmt"
)

func Seal(values ...any) string {
	data, _ := json.Marshal(values)
	return fmt.Sprintf("%x", sha256.Sum256(data))
}
