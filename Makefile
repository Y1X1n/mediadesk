.PHONY: check frontend go-check build test

check: frontend go-check

frontend:
	cd frontend && pnpm install --frozen-lockfile && pnpm typecheck && pnpm build

go-check:
	go vet ./...
	go test ./...

build: frontend
	go build -o mediadesk-go .

test:
	go test ./...
