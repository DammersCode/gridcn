import { NextResponse, type NextRequest } from 'next/server';
import { isMarkdownPreferred, rewritePath } from 'fumadocs-core/negotiation';
import { docsContentRoute, docsRoute } from '@/lib/shared';

const { rewrite: rewriteDocs } = rewritePath(
  `${docsRoute}{/*path}`,
  `${docsContentRoute}{/*path}/content.md`,
);
const { rewrite: rewriteSuffix } = rewritePath(
  `${docsRoute}{/*path}.md`,
  `${docsContentRoute}{/*path}/content.md`,
);

export default function proxy(request: NextRequest) {
  const result = rewriteSuffix(request.nextUrl.pathname);
  if (result) {
    return NextResponse.rewrite(new URL(result, request.nextUrl));
  }

  if (isMarkdownPreferred(request)) {
    const result = rewriteDocs(request.nextUrl.pathname);

    if (result) {
      return NextResponse.rewrite(new URL(result, request.nextUrl));
    }
  }

  const response = NextResponse.next();
  if (request.nextUrl.pathname.startsWith(`${docsRoute}/`)) {
    response.headers.append(
      'Link',
      `<${request.nextUrl.pathname}.md>; rel="alternate"; type="text/markdown", </llms.txt>; rel="describedby"`,
    );
  }
  return response;
}

// the rewrites and the Link header exist for docs pages only
export const config = { matcher: ["/docs", "/docs.md", "/docs/:path*"] };
