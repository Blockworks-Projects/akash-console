# Deploying the Akash Console Indexer on AWS EC2

This guide walks through deploying the Akash Console Indexer (`apps/indexer`) on an EC2 instance for production use.

---

## Prerequisites

- An AWS account with EC2 and (optionally) RDS access
- A PostgreSQL 14+ database (RDS recommended, or self-hosted on the instance)
- Familiarity with SSH, Docker, and basic Linux administration

---

## 1. Provision the EC2 Instance

### Recommended Instance Type

| Resource | Minimum | Recommended |
|----------|---------|-------------|
| CPU | 2 vCPUs | 4 vCPUs |
| Memory | 8 GB | 16 GB |
| Storage | 50 GB gp3 | 100 GB gp3 |
| Instance type | `t3.large` | `r6i.xlarge` |

The indexer's `prod` script allocates **8 GB of Node.js heap** (`--max-old-space-size=8192`), so 8 GB RAM is the bare minimum. 16 GB gives headroom for the OS, LevelDB cache, and PostgreSQL if co-located.

Storage needs depend on how much of the chain you index. The LevelDB block cache (`blocks.db`, `blockResults.db`) grows over time — plan for at least 50 GB, more for mainnet full history.

### Launch Steps

1. Launch an **Ubuntu 24.04 LTS** (or Amazon Linux 2023) AMI
2. Attach a **gp3 EBS volume** (50-100 GB) for data storage
3. Configure the **Security Group**:
   - Inbound: SSH (22) from your IP, HTTP (3079) from your VPC/load balancer
   - Outbound: All traffic (the indexer needs to reach RPC nodes on ports 443/26657 and PostgreSQL on 5432)

---

## 2. Install Dependencies

### Option A: Docker (Recommended)

```bash
# Install Docker
sudo apt update && sudo apt install -y docker.io docker-compose-plugin
sudo usermod -aG docker $USER
newgrp docker
```

### Option B: Native Node.js

```bash
# Install Volta (Node version manager used by this project)
curl https://get.volta.sh | bash
source ~/.bashrc

# Volta will automatically pick up the pinned Node.js version (>= 24.13.0)
# from the repo's package.json when you run npm commands inside the repo
```

---

## 3. Set Up PostgreSQL

### Option A: Amazon RDS (Recommended for Production)

1. Create a PostgreSQL 14+ RDS instance in the same VPC
2. Use `db.r6g.large` or larger depending on expected query load
3. Note the connection string: `postgres://user:password@host:5432/console_indexer`

### Option B: PostgreSQL on the EC2 Instance

```bash
sudo apt install -y postgresql postgresql-contrib
sudo -u postgres createuser indexer --pwprompt
sudo -u postgres createdb console_indexer --owner=indexer
```

Connection string: `postgres://indexer:yourpassword@localhost:5432/console_indexer`

---

## 4. Clone and Build

```bash
git clone https://github.com/akash-network/console.git
cd console
npm install
```

### Docker Build

```bash
# Build the indexer image using the shared Dockerfile
docker build \
  -f packages/docker/Dockerfile.node \
  --target production \
  --build-arg WORKSPACE=apps/indexer \
  -t console-indexer:latest \
  .
```

### Native Build

```bash
cd apps/indexer
npm run build
```

---

## 5. Configure Environment Variables

Create a `.env` file for the indexer:

```bash
# /home/ubuntu/console/apps/indexer/.env

# Required
ACTIVE_CHAIN=akash                    # akash | akashTestnet | akashSandbox
AKASH_DATABASE_CS=postgres://user:password@your-rds-host:5432/console_indexer

# Data storage
DATA_FOLDER=/data/indexer             # Path for LevelDB block cache
KEEP_CACHE=true                       # Retain cache between restarts

# Runtime
NODE_ENV=production
PORT=3079

# Optional
HEALTH_CHECKS_ENABLED=true            # Enable healthchecks.io pings
SENTRY_DSN=                           # Sentry error tracking DSN
STANDBY=false                         # Set true to idle without processing
EXECUTION_MODE=SyncOnly               # SyncOnly | RebuildStats | RebuildAll
```

Ensure the `DATA_FOLDER` directory exists and is writable:

```bash
sudo mkdir -p /data/indexer
sudo chown ubuntu:ubuntu /data/indexer
```

---

## 6. Run the Indexer

### Docker

```bash
docker run -d \
  --name indexer \
  --restart always \
  --env-file /home/ubuntu/console/apps/indexer/.env \
  -v /data/indexer:/data/indexer \
  -p 3079:3079 \
  console-indexer:latest
```

### Native

```bash
cd /home/ubuntu/console/apps/indexer
node --max-old-space-size=8192 --require ./dist/instrumentation.js ./dist/index.js
```

### Using systemd (Native, Production)

Create `/etc/systemd/system/akash-indexer.service`:

```ini
[Unit]
Description=Akash Console Indexer
After=network.target postgresql.service

[Service]
Type=simple
User=ubuntu
WorkingDirectory=/home/ubuntu/console/apps/indexer
EnvironmentFile=/home/ubuntu/console/apps/indexer/.env
ExecStart=/home/ubuntu/.volta/bin/node --max-old-space-size=8192 --require ./dist/instrumentation.js ./dist/index.js
Restart=always
RestartSec=10
LimitNOFILE=65536

[Install]
WantedBy=multi-user.target
```

Enable and start:

```bash
sudo systemctl daemon-reload
sudo systemctl enable akash-indexer
sudo systemctl start akash-indexer
sudo journalctl -u akash-indexer -f
```

---

## 7. Verify the Deployment

### Health Check

```bash
curl http://localhost:3079/status
```

This returns JSON with:
- Application version
- Memory usage (RSS, heap)
- Active RPC node count
- Scheduler task status (running/idle, error counts)
- Sync progress

### Node Status

```bash
curl http://localhost:3079/nodes
```

Returns the health and latency of RPC nodes the indexer is connected to.

### Logs

```bash
# Docker
docker logs -f indexer

# systemd
sudo journalctl -u akash-indexer -f
```

Watch for:
- `server started at http://localhost:3079` — successful boot
- Block sync messages indicating chain height progress
- Any Sequelize connection errors (database issues)

---

## 8. Production Hardening

### Load Balancer + TLS

Place an **Application Load Balancer (ALB)** in front of the instance:
- Target group: port 3079
- Health check path: `/status`
- Health check interval: 30s
- Attach an ACM certificate for HTTPS

### Monitoring

- **CloudWatch**: Monitor CPU, memory, disk, and network
- **Healthchecks.io**: Set `HEALTH_CHECKS_ENABLED=true` and configure task-specific check IDs:
  - `HEALTHCHECKS_SYNC_BLOCKS`
  - `HEALTHCHECKS_SYNC_AKT_PRICE_HISTORY`
  - `HEALTHCHECKS_SYNC_PROVIDER_INFO`
- **Sentry**: Set `SENTRY_DSN` for error tracking

### Database Backups

- **RDS**: Enable automated backups with a 7-day retention window
- **Self-hosted**: Set up `pg_dump` cron jobs

### LevelDB Cache Volume

For mainnet, the LevelDB cache can grow large. Consider:
- A dedicated EBS volume mounted at `/data/indexer`
- gp3 with provisioned IOPS if sync speed is a priority
- Regular EBS snapshots for disaster recovery

### Security

- Run the indexer as a non-root user
- Restrict Security Group inbound to only the ALB and SSH bastion
- Store the database connection string in AWS Secrets Manager and inject at runtime
- Keep `STANDBY=false` unless you intentionally want to pause processing

---

## 9. Operational Notes

### Initial Sync Time

A full mainnet sync from genesis takes a significant amount of time due to millions of blocks. If you have a `startHeight` configured in the chain definition, the indexer will skip earlier blocks.

### Execution Modes

| Mode | Use Case |
|------|----------|
| `SyncOnly` | Normal production operation — continuously syncs new blocks |
| `RebuildStats` | Re-processes all messages through indexers without re-downloading blocks. Use after indexer logic changes. |
| `RebuildAll` | Drops everything and re-syncs from RPC. Nuclear option. |

### Scaling Considerations

The indexer is a **single-instance service** — it is not designed to run multiple replicas against the same database. If you need high availability, use a standby instance with `STANDBY=true` and promote it if the primary fails.

### Scheduled Tasks Reference

| Task | Interval | Notes |
|------|----------|-------|
| Sync Blocks | 7s | Core sync loop |
| Sync Price History | 1h | AKT/USD price data |
| Sync Providers Info | 10s | Provider capacity polling (Akash only) |
| Provider IP Lookup | 30m | Geo-location (Akash only) |
| USD Spending Tracker | 1m | Daily spend calculations (Akash only) |
| Update Provider Uptime | 10m | Availability tracking (Akash only) |
| Address Balance Monitor | 10m | Account balance monitoring |
| Sync Keybase Info | 6h | Validator identity (genesis-only) |
