.PHONY: env infra dev ready restart-worker routes demo replay test integration export inspect stop
ANGLE ?= A
env:
	python3 scripts/init_env.py
infra: env
	docker compose up -d postgres redis n8n
dev: env
	docker compose config --quiet
	docker compose up -d --build
	$(MAKE) ready
ready:
	docker compose exec -T api python -m scripts.ready
restart-worker:
	docker compose restart worker
routes:
	docker compose exec -T api python -m scripts.routes
demo:
	docker compose exec -T api python -m scripts.demo $(ANGLE)
replay:
	docker compose exec -T api python -m scripts.replay $(WORKFLOW)
test:
	docker compose exec -T api python -m pytest -q -p no:cacheprovider tests
integration:
	python3 scripts/integration.py
export:
	python3 scripts/export.py
inspect:
	docker compose exec -T postgres psql -U content_studio -d content_studio < scripts/inspect.sql
stop:
	docker compose stop
