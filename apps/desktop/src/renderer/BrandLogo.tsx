import React from 'react';
import './BrandLogo.css';
const logo=new URL('../../../../assets/branding/clt-logo-original.png',import.meta.url).href;
export function BrandLogo({context='',className=''}:{context?:string;className?:string}){
  return <span className={`clt-brand-logo ${className}`}><span className="clt-brand-art"><img src={logo} alt="CLT — Computational Laws Theory" width={2172} height={724} draggable={false}/></span>{context&&<span className="clt-brand-context">{context}</span>}</span>;
}
