package axis.keycloak;

import java.util.List;

import org.keycloak.Config;
import org.keycloak.models.KeycloakSession;
import org.keycloak.models.KeycloakSessionFactory;
import org.keycloak.provider.ProviderConfigProperty;
import org.keycloak.services.clientpolicy.executor.ClientPolicyExecutorProvider;
import org.keycloak.services.clientpolicy.executor.ClientPolicyExecutorProviderFactory;

/**
 * Axis's Keycloak provider: the factory of the executor axis-redirect-addresses, see {@link RedirectAddressesExecutor} and
 * docs/reference/mcp-server.md#client-registration. Keycloak finds it through the file in META-INF/services.
 */
public class RedirectAddressesExecutorFactory implements ClientPolicyExecutorProviderFactory {

    public static final String ID = "axis-redirect-addresses";

    @Override
    public ClientPolicyExecutorProvider<?> create(KeycloakSession session) {
        return new RedirectAddressesExecutor();
    }

    @Override
    public void init(Config.Scope config) {
    }

    @Override
    public void postInit(KeycloakSessionFactory factory) {
    }

    @Override
    public void close() {
    }

    @Override
    public String getId() {
        return ID;
    }

    @Override
    public String getHelpText() {
        return "Accepts a redirect address only when it is https, or http on 127.0.0.1 or [::1].";
    }

    @Override
    public List<ProviderConfigProperty> getConfigProperties() {
        return List.of();
    }
}
