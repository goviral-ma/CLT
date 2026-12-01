const path=require('node:path');
const fs=require('node:fs/promises');
module.exports={
  packagerConfig:{name:'CLT',executableName:'CLT',asar:true,appBundleId:'org.clt.desktop',appCopyright:'Copyright 2026 CLT contributors',icon:path.join(__dirname,'assets','clt'),extraResource:[],afterCopyExtraResources:[async({buildPath,platform})=>{
    // Keep pnpm links relative: default fs.cp rewrites them to build-machine paths.
    const target=path.join(buildPath,platform==='darwin'?'CLT.app/Contents/Resources':'resources','runtime');
    await fs.cp(path.join(__dirname,'runtime'),target,{recursive:true,dereference:false,verbatimSymlinks:true});
  }],ignore:[/^\/(?!dist(?:\/|$)|package\.json$|LICENSE$|NOTICE$|THIRD_PARTY_NOTICES\.txt$|assets(?:\/|$))/,/\.map$/],...(process.env.APPLE_ID&&process.env.APPLE_APP_SPECIFIC_PASSWORD&&process.env.APPLE_TEAM_ID?{osxSign:{},osxNotarize:{appleId:process.env.APPLE_ID,appleIdPassword:process.env.APPLE_APP_SPECIFIC_PASSWORD,teamId:process.env.APPLE_TEAM_ID}}:{})},
  makers:[
    {name:'@electron-forge/maker-dmg',platforms:['darwin'],config:{name:'CLT',format:'ULFO'}},
    {name:'@electron-forge/maker-zip',platforms:['darwin','win32','linux']},
    {name:'@electron-forge/maker-squirrel',platforms:['win32'],config:{name:'CLT',authors:'CLT contributors',description:'Local formal knowledge for software projects.'}},
    {name:'@electron-forge/maker-deb',platforms:['linux'],config:{options:{maintainer:'CLT contributors',homepage:'https://github.com',categories:['Development']}}},
    {name:'@electron-forge/maker-rpm',platforms:['linux'],config:{options:{license:'Apache-2.0'}}}
  ],
};
