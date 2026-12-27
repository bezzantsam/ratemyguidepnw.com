'use client';

import {useEffect} from 'react';
import {movedWebsiteUrl} from '@/lib/website-plans/moved.mjs';

/** Patch 71: sends old /for-guides website links to /guide-websites. A #fragment never reaches the server, so the browser does it. */
export default function WebsiteSectionRedirect(){
  useEffect(()=>{
    function move(){
      const target=movedWebsiteUrl(window.location);
      if(target)window.location.replace(target);
    }
    move();
    window.addEventListener('hashchange',move);
    return()=>window.removeEventListener('hashchange',move);
  },[]);
  return null;
}
