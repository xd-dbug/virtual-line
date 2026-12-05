#!/usr/bin/env bash
# Build and deploy the stack, then the static site. Usage: scripts/deploy.sh local|aws
set -euo pipefail

TARGET="${1:?usage: scripts/deploy.sh local|aws}"
STACK=virtual-line
export AWS_DEFAULT_REGION=us-east-1   # keep in sync with samconfig.toml

if [[ "$TARGET" == "local" ]]; then
  export AWS_ENDPOINT_URL=http://localhost:4566
  export AWS_ACCESS_KEY_ID=test AWS_SECRET_ACCESS_KEY=test
fi

sam build    # installs src/package.json (web-push) into each function; sam deploy then uses .aws-sam/build
sam deploy --config-env "$TARGET"

output() {
  aws cloudformation describe-stacks --stack-name "$STACK" \
    --query "Stacks[0].Outputs[?OutputKey=='$1'].OutputValue" --output text
}
API_ID=$(output ApiId)
BUCKET=$(output SiteBucketName)

if [[ "$TARGET" == "local" ]]; then
  API_URL="http://$API_ID.execute-api.localhost:4566"
  WS_URL=""   # LocalEmu cannot create WebSocket APIs; pages fall back to polling
  SITE_URL="http://$BUCKET.s3-website.localhost:4566"
else
  API_URL=$(output ApiUrl)
  WS_URL=$(output WsUrl)
  SITE_URL=$(output SiteUrl)
fi

echo "window.API_URL = \"$API_URL\"; window.WS_URL = \"$WS_URL\";" > site/config.js
aws s3 sync site/ "s3://$BUCKET" --delete

echo "API:  $API_URL"
echo "Site: $SITE_URL"