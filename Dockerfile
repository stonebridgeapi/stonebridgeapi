# MCP server (stdio). Needs APIFY_TOKEN at run time to fetch transcripts;
# it starts and lists its tools without one.
FROM node:22-alpine
RUN npm install -g stonebridgeapi@0.2.1
ENTRYPOINT ["stonebridgeapi", "mcp"]
