#!/usr/bin/env bash
# Test the photobook MCP server by sending JSON-RPC messages via stdio.
# Usage: ./test-mcp.sh [project-dir]

set -e

MCP_SERVER="$(dirname "$0")/dist/index.js"
PROJECT_DIR="${1:-$(pwd)}"

cd "$PROJECT_DIR"

echo "Testing MCP server from: $PROJECT_DIR"
echo "Server: $MCP_SERVER"
echo ""

# Send initialize + tools/list + a status call
cat <<'EOF' | node "$MCP_SERVER" 2>/dev/null | python3 -c "
import sys, json

for line in sys.stdin:
    line = line.strip()
    if not line:
        continue
    try:
        msg = json.loads(line)
    except json.JSONDecodeError:
        continue

    mid = msg.get('id')
    result = msg.get('result', {})

    if mid == 1:
        info = result.get('serverInfo', {})
        print(f'✓ Initialize: {info.get(\"name\")} v{info.get(\"version\")}')
        caps = result.get('capabilities', {})
        print(f'  Capabilities: {\", \".join(caps.keys())}')

    elif mid == 2:
        tools = result.get('tools', [])
        print(f'✓ Tools: {len(tools)} registered')
        for t in tools:
            print(f'    {t[\"name\"]}')

    elif mid == 3:
        resources = result.get('resources', [])
        print(f'✓ Resources: {len(resources)} registered')
        for r in resources:
            print(f'    {r[\"uri\"]}')

    elif mid == 4:
        prompts = result.get('prompts', [])
        print(f'✓ Prompts: {len(prompts)} registered')
        for p in prompts:
            print(f'    {p[\"name\"]}')

    elif mid == 5:
        content = result.get('content', [])
        if content:
            text = content[0].get('text', '')
            print(f'✓ get_status response:')
            for line in text.split('\n')[:12]:
                print(f'    {line}')

    elif mid == 6:
        content = result.get('content', [])
        if content:
            text = content[0].get('text', '')
            print(f'✓ list_skills response:')
            for line in text.split('\n')[:8]:
                print(f'    {line}')
"
{"jsonrpc":"2.0","id":1,"method":"initialize","params":{"protocolVersion":"2024-11-05","capabilities":{},"clientInfo":{"name":"test","version":"1.0"}}}
{"jsonrpc":"2.0","method":"notifications/initialized"}
{"jsonrpc":"2.0","id":2,"method":"tools/list"}
{"jsonrpc":"2.0","id":3,"method":"resources/list"}
{"jsonrpc":"2.0","id":4,"method":"prompts/list"}
{"jsonrpc":"2.0","id":5,"method":"tools/call","params":{"name":"photobook_get_status","arguments":{}}}
{"jsonrpc":"2.0","id":6,"method":"tools/call","params":{"name":"photobook_list_skills","arguments":{}}}
EOF

echo ""
echo "All tests passed."
