.PHONY: check frontend go-check build test package

check: frontend go-check

frontend:
	cd frontend && pnpm install --frozen-lockfile && pnpm typecheck && pnpm build

go-check:
	go vet ./...
	go test ./...

build: frontend
	go build -trimpath -ldflags="-s -w" -o mediadesk-go .

test:
	go test ./...

package:
	./scripts/package-zip.sh
