

\# Twiggy Genie – System Architecture



\## High-Level Architecture



```mermaid

flowchart TB

&#x20;   USER\["User"]



&#x20;   FE\["Next.js Genie Web App<br/>Port 3000<br/>REST + SSE Streaming"]



&#x20;   API\["Commerce \& Agent API<br/>FastAPI · Port 8000"]



&#x20;   AGENT\["LangGraph Genie Agent"]



&#x20;   CLIENT\["Authenticated MCP Client"]



&#x20;   MCP\["Twiggy MCP Server<br/>Port 8001 · /mcp<br/>Streamable HTTP<br/>Bearer JWT Authentication"]



&#x20;   TOOLS\["8 Required MCP Tools"]



&#x20;   DB\[("PostgreSQL / SQLite Database<br/>120 Restaurants<br/>3,000 Dishes<br/>12 Entities")]



&#x20;   USER --> FE

&#x20;   FE -->|"REST API + SSE"| API

&#x20;   API --> AGENT

&#x20;   AGENT <--> CLIENT

&#x20;   CLIENT <-->|"HTTP + Bearer JWT"| MCP

&#x20;   MCP --> TOOLS

&#x20;   TOOLS --> DB



&#x20;   style FE fill:#fff3cc,stroke:#d4af37,color:#111

&#x20;   style API fill:#fff3cc,stroke:#d4af37,color:#111

&#x20;   style AGENT fill:#f5e7a8,stroke:#b89520,color:#111

&#x20;   style MCP fill:#fff3cc,stroke:#d4af37,color:#111

&#x20;   style DB fill:#eeeeee,stroke:#555,color:#111

```



\## Authentication



The Commerce API forwards the authenticated user's Bearer JWT when communicating with the MCP server.



\## Technology Stack



\- Frontend: Next.js

\- Backend: FastAPI

\- Agent orchestration: LangGraph

\- Tool integration: Model Context Protocol (MCP)

\- MCP transport: Streamable HTTP

\- Authentication: Bearer JWT

\- Database: PostgreSQL / SQLite



