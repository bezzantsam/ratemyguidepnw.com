export function handleGuideOfferings(request: Request, createClient: any, env: NodeJS.ProcessEnv,
  washingtonListings?: () => {sourceId:string;listingSha256:string}[], nationalProfiles?: ReadonlyMap<string,string>): Promise<Response>;
