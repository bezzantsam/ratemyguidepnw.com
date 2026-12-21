import type {GuideSource} from './launch-client';

export type LinkedReview = {source:GuideSource; id:string; profilePath:string};

export function linkedModerationReview(source:unknown, review:unknown):LinkedReview|null {
  if(typeof source!=='string'||typeof review!=='string'||
    !/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/.test(review))return null;
  if(/^OG\.\d{7}(?:\.[A-Z0-9&]+)?$/.test(source))return {id:review,source:{jurisdiction:'OR',sourceId:source},
    profilePath:'/guides/'+source.toLowerCase().replace(/[^a-z0-9]+/g,'-').replace(/-$/,'')};
  if(/^wa-\d{3,9}$/.test(source))return {id:review,source:{jurisdiction:'WA',sourceId:source},
    profilePath:'/washington/'+source};
  return null;
}
