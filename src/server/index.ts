const CURRENT_APP_VERSION = "2026.12.29-v1";

export default {
	async fetch(request: Request, env: AppEnv): Promise<Response> {
		const url = new URL(request.url);
		if (url.pathname === "/api/version") {
			return new Response(JSON.stringify({ version: CURRENT_APP_VERSION }), {
				headers: {
					"Content-Type": "application/json",
					"Cache-Control": "no-store",
				},
			});
		}
		return (
			(await routePartykitRequest(request, env)) ||
			env.ASSETS.fetch(request)
		);
	},
} satisfies ExportedHandler<AppEnv>;
