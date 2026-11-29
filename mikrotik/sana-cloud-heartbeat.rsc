# SANA NET RouterOS 6.49.x outbound heartbeat
# Replace the three values below before importing.
:local apiUrl "https://sana-net-control.vercel.app/api/router-agent/heartbeat";
:local routerId "YOUR_ROUTER_ID";
:local routerToken "PASTE_ONE_TIME_ROUTER_TOKEN_HERE";
:local vercelBypass "PASTE_VERCEL_BYPASS_SECRET_HERE";

:local routerVersion [/system resource get version];
:local payload ("{\"routerId\":\"".$routerId."\",\"version\":\"".$routerVersion."\"}");

:do {
  :local response [/tool fetch url=$apiUrl http-method=post http-header-field=("Content-Type:application/json,Authorization:Bearer ".$routerToken.",x-vercel-protection-bypass:".$vercelBypass) http-data=$payload output=user as-value check-certificate=yes];
  :if (($response->"status") = "finished") do={
    :log info ("SANA NET cloud heartbeat sent for ".$routerId);
  } else={
    :log warning "SANA NET cloud heartbeat did not finish";
  }
} on-error={
  :log warning "SANA NET cloud heartbeat failed; check DNS, TLS certificate store and internet access";
}
