'use strict';

const { postForm, postJson, getJson, HttpError } = require('../http');

/**
 * Microsoft → Xbox Live → XSTS → Minecraft authentication.
 *
 * Two kinds of OAuth client are supported:
 *  - The public Minecraft "Live" client (default), which works without registering an Azure app.
 *  - Your own Azure application client id (Settings → Developer), using the v2.0 endpoints.
 */
const DEFAULT_CLIENT_ID = '00000000402b5328';

function clientConfig(customClientId) {
  const id = (customClientId || '').trim();
  if (!id || id === DEFAULT_CLIENT_ID) {
    return {
      clientId: DEFAULT_CLIENT_ID,
      authorizeUrl: 'https://login.live.com/oauth20_authorize.srf',
      tokenUrl: 'https://login.live.com/oauth20_token.srf',
      redirectUri: 'https://login.live.com/oauth20_desktop.srf',
      scope: 'service::user.auth.xboxlive.com::MBI_SSL',
      rpsPrefix: '',
    };
  }
  return {
    clientId: id,
    authorizeUrl: 'https://login.microsoftonline.com/consumers/oauth2/v2.0/authorize',
    tokenUrl: 'https://login.microsoftonline.com/consumers/oauth2/v2.0/token',
    redirectUri: 'https://login.microsoftonline.com/common/oauth2/nativeclient',
    scope: 'XboxLive.signin offline_access',
    rpsPrefix: 'd=',
  };
}

function authorizeUrl(cfg) {
  const p = new URLSearchParams({
    client_id: cfg.clientId,
    response_type: 'code',
    redirect_uri: cfg.redirectUri,
    scope: cfg.scope,
    prompt: 'select_account',
  });
  return `${cfg.authorizeUrl}?${p.toString()}`;
}

const XSTS_ERRORS = {
  2148916227: 'This account is banned from Xbox services.',
  2148916229: 'This account is restricted by parental controls. An adult must allow online play on the Xbox family settings.',
  2148916233: 'This Microsoft account has no Xbox profile yet. Sign in once at minecraft.net or xbox.com to create one, then try again.',
  2148916234: 'You need to accept the Xbox terms of service. Sign in at xbox.com once, then try again.',
  2148916235: 'Xbox Live is not available in your region.',
  2148916236: 'This account needs adult verification (South Korea). Visit xbox.com to verify.',
  2148916237: 'This account needs adult verification (South Korea). Visit xbox.com to verify.',
  2148916238: 'This is a child account. An adult must add it to a Microsoft family before it can play.',
};

async function exchangeCode(cfg, code) {
  return postForm(cfg.tokenUrl, {
    client_id: cfg.clientId,
    code,
    grant_type: 'authorization_code',
    redirect_uri: cfg.redirectUri,
    scope: cfg.scope,
  });
}

async function refreshMicrosoft(cfg, refreshToken) {
  try {
    return await postForm(cfg.tokenUrl, {
      client_id: cfg.clientId,
      refresh_token: refreshToken,
      grant_type: 'refresh_token',
      redirect_uri: cfg.redirectUri,
      scope: cfg.scope,
    });
  } catch (err) {
    if (err instanceof HttpError && (err.status === 400 || err.status === 401)) {
      const e = new Error('Your Microsoft sign-in has expired. Please sign in again.');
      e.code = 'REAUTH';
      throw e;
    }
    throw err;
  }
}

async function xboxLive(cfg, msAccessToken) {
  const xbl = await postJson('https://user.auth.xboxlive.com/user/authenticate', {
    Properties: { AuthMethod: 'RPS', SiteName: 'user.auth.xboxlive.com', RpsTicket: `${cfg.rpsPrefix}${msAccessToken}` },
    RelyingParty: 'http://auth.xboxlive.com',
    TokenType: 'JWT',
  });
  let xsts;
  try {
    xsts = await postJson('https://xsts.auth.xboxlive.com/xsts/authorize', {
      Properties: { SandboxId: 'RETAIL', UserTokens: [xbl.Token] },
      RelyingParty: 'rp://api.minecraftservices.com/',
      TokenType: 'JWT',
    });
  } catch (err) {
    if (err instanceof HttpError && err.status === 401) {
      let xerr;
      try {
        xerr = JSON.parse(err.body).XErr;
      } catch {
        xerr = null;
      }
      throw new Error(XSTS_ERRORS[xerr] || `Xbox Live refused the sign-in (error ${xerr || 401}).`);
    }
    throw err;
  }
  const uhs = xsts.DisplayClaims && xsts.DisplayClaims.xui && xsts.DisplayClaims.xui[0] && xsts.DisplayClaims.xui[0].uhs;
  const xid = xbl.DisplayClaims && xbl.DisplayClaims.xui && xbl.DisplayClaims.xui[0] && xbl.DisplayClaims.xui[0].xid;
  return { token: xsts.Token, uhs, xuid: xid || '' };
}

async function minecraftLogin(xsts) {
  try {
    return await postJson('https://api.minecraftservices.com/authentication/login_with_xbox', {
      identityToken: `XBL3.0 x=${xsts.uhs};${xsts.token}`,
    });
  } catch (err) {
    if (err instanceof HttpError && err.status === 403) {
      throw new Error(
        'Minecraft services rejected this app registration. If you set a custom Azure client ID, it must be approved by Mojang for Minecraft login.'
      );
    }
    throw err;
  }
}

async function minecraftProfile(mcAccessToken) {
  try {
    return await getJson('https://api.minecraftservices.com/minecraft/profile', {
      headers: { Authorization: `Bearer ${mcAccessToken}` },
    });
  } catch (err) {
    if (err instanceof HttpError && err.status === 404) {
      throw new Error(
        "This Microsoft account doesn't own Minecraft: Java Edition, or hasn't picked a username yet. Visit minecraft.net to buy the game or set up your profile."
      );
    }
    throw err;
  }
}

/** Full sign-in from Microsoft tokens to a Minecraft session. */
async function completeLogin(cfg, msTokens) {
  const xsts = await xboxLive(cfg, msTokens.access_token);
  const mc = await minecraftLogin(xsts);
  const profile = await minecraftProfile(mc.access_token);
  const skin = (profile.skins || []).find((s) => s.state === 'ACTIVE') || (profile.skins || [])[0];
  return {
    type: 'microsoft',
    username: profile.name,
    uuid: profile.id,
    xuid: xsts.xuid,
    accessToken: mc.access_token,
    expiresAt: Date.now() + (Number(mc.expires_in) || 86400) * 1000,
    refreshToken: msTokens.refresh_token,
    skinUrl: skin ? skin.url : null,
    skinVariant: skin ? skin.variant : null,
  };
}

module.exports = {
  DEFAULT_CLIENT_ID,
  clientConfig,
  authorizeUrl,
  exchangeCode,
  refreshMicrosoft,
  completeLogin,
  minecraftProfile,
};
