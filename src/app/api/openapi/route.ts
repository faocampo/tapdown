import { NextRequest, NextResponse } from "next/server";
import { curveOpenApiDocument } from "@/modules/kanban/application/openapi";
export async function GET(request: NextRequest) { return NextResponse.json(curveOpenApiDocument(request.nextUrl.origin), { headers: { "cache-control": "public, max-age=300" } }); }
