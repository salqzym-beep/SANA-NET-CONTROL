# SANA NET RouterOS 6.49.x outbound agent
# IMPORTANT: Replace __PASTE_SANA_ROUTER_TOKEN_HERE__ locally on the router.
# Never commit the real token to GitHub or paste it into the admin web page.
# API URL below is the Preview branch alias, not Production.
:local apiBase "https://sana-net-control-git-fix-sana-admin-l-831eb7-sah-buyervercelapp.vercel.app/api/router/agent/ros"
:local routerToken "__PASTE_SANA_ROUTER_TOKEN_HERE"

:if ([:len $routerToken] < 32 || $routerToken = "__PASTE_SANA_ROUTER_TOKEN_HERE") do={
    :log error "SANA agent: set router token in this script before enabling it"
    :error "SANA_ROUTER_TOKEN is not configured"
}

:local identity [/system identity get name]
:local rosVersion [/system resource get version]
:local uptime [/system resource get uptime]
:local cpu [/system resource get cpu-load]
:local freeMem [/system resource get free-memory]

# Heartbeat is POSTed as JSON. Certificate validation remains enabled.
:do {
    /tool fetch url=($apiBase . "/heartbeat") http-method=post check-certificate=yes \
        http-header-field=("Content-Type: application/json,X-Sana-Router-Token: " . $routerToken) \
        http-data=("{\"identity\":\"" . $identity . "\",\"version\":\"" . $rosVersion . "\",\"uptime\":\"" . $uptime . "\",\"cpuLoad\":" . $cpu . ",\"freeMemory\":" . $freeMem . "}") output=none
} on-error={
    :log warning "SANA agent: heartbeat failed; check HTTPS, DNS, Preview deployment and token"
    :error "heartbeat failed"
}

# Fetch one command. The response is NONE or id|action|username|password|profile|server|comment
:local pollResult [/tool fetch url=($apiBase . "/next") http-method=get check-certificate=yes \
    http-header-field=("X-Sana-Router-Token: " . $routerToken) output=user as-value]
:local line ($pollResult->"data")
:if ([:len $line] = 0 || $line = "NONE") do={ :return }

:local p1 [:find $line "|"]
:if ([:typeof $p1] = "nil") do={ :log error "SANA agent: invalid command response"; :return }
:local rest [:pick $line ($p1 + 1) [:len $line]]
:local commandId [:pick $line 0 $p1]
:local p2 [:find $rest "|"]
:if ([:typeof $p2] = "nil") do={ :log error "SANA agent: invalid action response"; :return }
:local action [:pick $rest 0 $p2]
:set rest [:pick $rest ($p2 + 1) [:len $rest]]

:local fields {}
:for i from=1 to=5 do={
    :local pos [:find $rest "|"]
    :if ([:typeof $pos] = "nil") do={ :set fields ($fields, $rest); :set rest ""; } else={
        :set fields ($fields, [:pick $rest 0 $pos])
        :set rest [:pick $rest ($pos + 1) [:len $rest]]
    }
}
:local username ($fields->0)
:local password ($fields->1)
:local profile ($fields->2)
:local server ($fields->3)
:local comment ($fields->4)
:local resultText "executed"
:local success true

:do {
    :if ($action = "get-resource") do={
        :set resultText ("version=" . $rosVersion . ";uptime=" . $uptime . ";cpu=" . $cpu . ";free-memory=" . $freeMem)
    } else={
        :if ($action = "get-interfaces") do={
            :set resultText "interfaces-read-request-accepted"
            /interface print
        } else={
            :if ($action = "get-hotspot-active") do={
                :set resultText "hotspot-active-read-request-accepted"
                /ip hotspot active print
            } else={
                :if ($action = "get-hotspot-users") do={
                    :set resultText "hotspot-users-read-request-accepted"
                    /ip hotspot user print
                } else={
                    :if ($action = "disconnect-hotspot-user") do={
                        /ip hotspot active remove [find where user=$username]
                        :set resultText ("disconnected=" . $username)
                    } else={
                        :if ($action = "create-hotspot-user") do={
                            :if ([:len $profile] > 0 && [:len $server] > 0) do={
                                /ip hotspot user add name=$username password=$password profile=$profile server=$server comment=$comment
                            } else={
                                :if ([:len $profile] > 0) do={ /ip hotspot user add name=$username password=$password profile=$profile comment=$comment } else={
                                    /ip hotspot user add name=$username password=$password comment=$comment
                                }
                            }
                            :set resultText ("created=" . $username)
                        } else={
                            :if ($action = "disable-hotspot-user") do={
                                /ip hotspot user set [find where name=$username] disabled=yes
                                :set resultText ("disabled=" . $username)
                            } else={
                                :if ($action = "enable-hotspot-user") do={
                                    /ip hotspot user set [find where name=$username] disabled=no
                                    :set resultText ("enabled=" . $username)
                                } else={
                                    :set success false
                                    :set resultText "unsupported-action"
                                }
                            }
                        }
                    }
                }
            }
        }
    }
} on-error={
    :set success false
    :set resultText ("failed-action=" . $action)
    :log error ("SANA agent: command failed: " . $action)
}

# Return the result to the queue. Result text is deliberately kept simple and JSON-safe.
:local okText "true"
:if ($success = false) do={ :set okText "false" }
:do {
    /tool fetch url=($apiBase . "/result") http-method=post check-certificate=yes \
        http-header-field=("Content-Type: application/json,X-Sana-Router-Token: " . $routerToken) \
        http-data=("{\"commandId\":\"" . $commandId . "\",\"ok\":" . $okText . ",\"result\":\"" . $resultText . "\"}") output=none
} on-error={
    :log error ("SANA agent: could not report command result " . $commandId)
}
