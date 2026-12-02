package axis.keycloak;

import java.util.List;
import java.util.regex.Pattern;

import org.keycloak.OAuthErrorException;
import org.keycloak.representations.idm.ClientPolicyExecutorConfigurationRepresentation;
import org.keycloak.representations.idm.ClientRepresentation;
import org.keycloak.services.clientpolicy.ClientPolicyContext;
import org.keycloak.services.clientpolicy.ClientPolicyEvent;
import org.keycloak.services.clientpolicy.ClientPolicyException;
import org.keycloak.services.clientpolicy.context.ClientCRUDContext;
import org.keycloak.services.clientpolicy.executor.ClientPolicyExecutorProvider;

/**
 * Axis's Keycloak provider: the client policy executor that checks the redirect addresses of a client, as
 * docs/reference/mcp-server.md#client-registration says. An address is accepted only when it is https, or http on 127.0.0.1
 * or [::1] with any port and path. A wildcard, white space and every other address, http://localhost included, is refused with the
 * error code that Keycloak's secure-client-uris-pattern executor gives. The same rule applies to the client id: one that is an http
 * address, as a client made from a Client ID Metadata Document has, is accepted only on 127.0.0.1 or [::1]. Keycloak's own switch for
 * http documents cannot tell a loopback host from a listed one, see docs/reference/mcp-server.md#client-registration. The rules take no configuration.
 * The provider is described in docs/reference/identity-provider.md#axiss-keycloak-provider.
 *
 * The executor reads only the events REGISTER and UPDATE with a context that carries the proposed client. For every other
 * event and context, and for a client without redirect addresses and with no http client id, it does nothing and never throws.
 */
public class RedirectAddressesExecutor implements ClientPolicyExecutorProvider<ClientPolicyExecutorConfigurationRepresentation> {

    private static final Pattern HTTPS = Pattern.compile("^https://[^\\s*]+$");
    private static final Pattern LOOPBACK_HTTP = Pattern.compile("^http://(127\\.0\\.0\\.1|\\[::1\\])(:[0-9]{1,5})?(/[^\\s*]*)?$");
    private static final Pattern LOOPBACK_HTTP_CLIENT_ID = Pattern.compile("^http://(127\\.0\\.0\\.1|\\[::1\\])(:[0-9]{1,5})?(/.*)?$");

    @Override
    public String getProviderId() {
        return RedirectAddressesExecutorFactory.ID;
    }

    @Override
    public void executeOnEvent(ClientPolicyContext context) throws ClientPolicyException {
        ClientPolicyEvent event = context.getEvent();
        if (event != ClientPolicyEvent.REGISTER && event != ClientPolicyEvent.UPDATE) {
            return;
        }
        if (!(context instanceof ClientCRUDContext crud)) {
            return;
        }
        ClientRepresentation client = crud.getProposedClientRepresentation();
        if (client == null) {
            return;
        }
        String clientId = client.getClientId();
        if (clientId != null && clientId.regionMatches(true, 0, "http://", 0, 7) && !LOOPBACK_HTTP_CLIENT_ID.matcher(clientId).matches()) {
            throw new ClientPolicyException(OAuthErrorException.INVALID_CLIENT_METADATA, "Invalid client id");
        }
        List<String> redirectUris = client.getRedirectUris();
        if (redirectUris == null) {
            return;
        }
        for (String address : redirectUris) {
            if (address == null || !(HTTPS.matcher(address).matches() || LOOPBACK_HTTP.matcher(address).matches())) {
                throw new ClientPolicyException(OAuthErrorException.INVALID_CLIENT_METADATA, "Invalid redirect address");
            }
        }
    }
}
