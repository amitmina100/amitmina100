# role - OpenAI - Engineering Manager, Infrastructure (Core Experimentation)

Source: OpenAI job description. Applied AI Engineering, Seattle.
Org context: Statsig, post-acquisition, being integrated into OpenAI.

## 1. GROUND TRUTH

This is a **management-first** role: the deliverable is a high-performing
infrastructure engineering organization, not code. The hire leads one of two
teams — Analytics (high-throughput ingestion, distributed processing,
analytics infrastructure) or Configuration (low-latency config delivery, SDK
and server-side evaluation, distributed control planes) — and owns technical
direction, execution, hiring and operational standards across it. Success is
measured organizationally and operationally: clear technical ownership and
execution mechanisms, a platform that holds latency, availability, data
freshness, correctness and efficiency as OpenAI's usage grows, and complexity
reduced rather than added while evolving an architecture that already exists.
The management is explicitly senior — the org includes **engineering managers
beneath the hire**, plus senior technical leaders and infrastructure
engineers, so this is a manager-of-managers seat, not a first-line team lead.
Non-negotiables: deep hands-on-credible infrastructure background in at least
one of low-latency configuration delivery or large-scale data ingestion and
processing; substantial engineering leadership experience over infrastructure,
distributed systems, data platform or backend platform teams; the technical
standing to run an architecture review with staff and principal engineers and
challenge their assumptions; and distributed-systems first principles
(scalability, availability, latency, consistency, fault tolerance,
efficiency). One further condition is stated and unusual: comfort leading
through **post-acquisition platform integration** during rapid growth.

LEVEL: senior engineering manager / director-equivalent — manager-of-managers.
Stated in the JD ("including engineering managers"), not inferred.

COMP BAND: **not present in the provided description.** Nothing downstream may
treat any band or stretch as known. Must be supplied before any comp,
over-experience or retention judgement is made.

## 2. IS

- A manager of managers: the org contains engineering managers, senior
  technical leaders and infrastructure engineers, and the hire develops an
  engineering leadership bench, not just engineers.
- Deep in **one** of two specific infrastructure domains — low-latency
  configuration management and delivery, or large-scale data ingestion and
  processing. Depth in one is sufficient; breadth across both is not required.
- Technically current enough to be a **senior escalation point**: works
  designs through with staff and principal engineers, challenges assumptions,
  rules on architectural tradeoffs and scaling constraints.
- Builds product infrastructure **on top of existing primitives** (compute,
  storage, networking, data) rather than building those primitives.
- Runs operational excellence as a discipline: reliability, observability,
  incident response, capacity planning, performance, resource efficiency.
- Inherits and evolves an **established platform** — the explicit mandate is
  to preserve Statsig's architectural strengths while simplifying and
  improving it. Rewrite instincts are a liability here.
- Has led **business-critical production systems** where an outage is a
  company-level event, not a degraded feature.
- Can operate through post-acquisition integration and rapid growth: two
  engineering cultures, a platform with external customers, shifting
  priorities.
- Establishes mechanisms — technical ownership, engineering standards,
  planning and execution processes — across multiple parallel workstreams.
- Partners across product engineering, data, research and core infrastructure
  to turn product requirements into platform capabilities.

## 3. IS NOT

- **Senior / Staff / Principal IC infrastructure engineer.** Shares: distributed
  systems, latency, scalability, fault tolerance, config delivery, data
  pipelines, architecture reviews. Not this role: the deliverable is an
  organization. A brilliant IC with no leadership track record is the adjacent
  role; technical standing alone does not match.
- **First-line engineering manager / team lead.** Shares: engineering
  management, hiring, execution, 1:1s, roadmaps. Not this role: the JD names
  engineering managers inside the org and a leadership bench to develop, so a
  candidate who has only ever managed ICs directly is a level below.
- **Data Engineering / Analytics Engineering manager.** Shares: data
  ingestion, pipelines, analytics infrastructure, data freshness, correctness,
  warehouses. Not this role when the work is building datasets, models or
  reporting for consumers. Here analytics is a **platform others build on**,
  judged on throughput, latency and reliability, not on the insights it yields.
- **Data Science / Experimentation Science manager.** Shares: experimentation,
  A/B testing, statistics, metrics, rollouts, feature flags. Not this role —
  the sharpest confusion in this JD. The hire builds the *infrastructure that
  executes* experiments; they are not a statistician and do not design
  experimental methodology or own metric definitions.
- **SRE / Platform Reliability manager.** Shares: availability, observability,
  incident response, capacity planning, operational excellence, production
  systems. Not this role: reliability is a property the hire is accountable
  for, not the team's product. This team ships configuration and analytics
  capability; it does not exist to keep someone else's service up.
- **Core / Cloud Infrastructure manager.** Shares: compute, storage,
  networking, infrastructure primitives, scale. Not this role: the JD says
  explicitly to build *on top of* those primitives. Someone whose career is
  building the primitives themselves is the partner team, not this seat.
- **AI / ML Infrastructure or Research Infrastructure manager.** Shares:
  OpenAI, "Applied AI Engineering", AI products, scale, GPUs. Not this role —
  the second-sharpest confusion. The company is an AI company and the platform
  serves AI products, but the role itself requires **no AI, ML or
  post-training capability whatsoever**. Training infrastructure, inference
  serving, GPU scheduling and model work are all out of scope. Treat AI
  experience here as neutral: neither credit nor gap.
- **Product Engineering manager (growth / experimentation consumer).** Shares:
  feature flags, rollouts, experiments, product velocity. Not this role: they
  are the customer of this platform, not its builder.
- **Developer Experience / Internal Tools manager.** Shares: SDKs, internal
  platform, developer-facing surfaces, adoption. Not this role: the SDK here
  is a server-side evaluation path with hard latency budgets, an
  infrastructure artifact rather than a productivity tool.

## 4. DISAMBIGUATION RULE

Match only when the candidate has **all three** of: substantial engineering
leadership over infrastructure, distributed-systems, data-platform or
backend-platform teams — at manager-of-managers scope or credibly ready for
it; demonstrated depth in low-latency configuration delivery **or**
large-scale data ingestion and processing; and the technical standing to lead
an architecture review with staff and principal engineers and overrule them on
evidence. Any two of the three is an adjacent role, not this one. Reject —
however dense the keyword overlap — when the strength is individual technical
contribution with no org-building record, managing a single team of ICs with
no leaders developed beneath them, experimentation **methodology** or
statistics rather than the infrastructure that runs experiments, keeping
systems up (SRE) rather than shipping platform capability, or building
infrastructure primitives rather than building on them. Absence of AI/ML
experience is **never** a reject and never a gap; the role requires none.
Credit, specifically and rarely, for having led an acquired platform through
integration into a larger engineering organization.
