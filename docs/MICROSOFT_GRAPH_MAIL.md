# Microsoft Graph mail setup

Pal approved sending repozitorium.hu mail through Microsoft Graph, restricted to `repozitorium@jovogazdasag.eu`. GoDaddy hosting cannot connect to Microsoft 365 SMTP on ports 587 and 465; those connections time out. HTTPS works, so production mail uses Graph over HTTPS.

Do not commit the tenant ID together with a client secret, and do not commit the client secret. Do not send a real message from this repository until Pal asks.

## Recommended production settings

```text
MAIL_TRANSPORT=graph
MAIL_FROM=repozitorium@jovogazdasag.eu
MS_GRAPH_TENANT_ID=
MS_GRAPH_CLIENT_ID=
MS_GRAPH_CLIENT_SECRET=
```

`MAIL_TRANSPORT` may be `graph` or `smtp`. Graph is the recommended production transport. Preview mode ignores Graph and SMTP and stores messages in the local preview mailbox.

In Graph mode the website:

- requests an app-only token with the OAuth 2.0 client credentials flow;
- sends with `POST https://graph.microsoft.com/v1.0/users/repozitorium@jovogazdasag.eu/sendMail`;
- rejects any `MAIL_FROM` other than `repozitorium@jovogazdasag.eu`;
- does not fall back to SMTP if Graph fails.

## Token request

```http
POST https://login.microsoftonline.com/{MS_GRAPH_TENANT_ID}/oauth2/v2.0/token
Content-Type: application/x-www-form-urlencoded

client_id={MS_GRAPH_CLIENT_ID}
&client_secret={MS_GRAPH_CLIENT_SECRET}
&scope=https://graph.microsoft.com/.default
&grant_type=client_credentials
```

## Microsoft permission model

The Microsoft side grants permission only through Exchange Online RBAC for Applications, scoped to the single mailbox `repozitorium@jovogazdasag.eu`. Do not grant the tenant-wide Microsoft Graph `Mail.Send` application permission in Microsoft Entra ID. Entra grants and Exchange RBAC grants are additive: an unscoped Entra `Mail.Send` grant would cancel the mailbox restriction.

These steps are for the Microsoft administrator, when Pal asks. They are not run from this repository.

1. Register an app in Microsoft Entra ID and create a client secret. Store the tenant ID, client ID, and client secret only in the server environment.
2. In Microsoft Entra ID, leave Microsoft Graph `Mail.Send` ungranted for this app.
3. In Exchange Online PowerShell, create a pointer to the app's service principal. Use the enterprise application IDs, not the App registrations object IDs:

```powershell
New-ServicePrincipal -AppId <client-id> -ObjectId <service-principal-object-id> -DisplayName "repozitorium.hu mail"
```

4. Create a regular management scope for that one mailbox. Exclusive scopes do not restrict app access.

```powershell
New-ManagementScope -Name "repozitorium.hu sender" -RecipientRestrictionFilter "EmailAddresses -eq 'repozitorium@jovogazdasag.eu'"
```

5. Assign only the scoped application role:

```powershell
New-ManagementRoleAssignment -App <client-id> -Role "Application Mail.Send" -CustomResourceScope "repozitorium.hu sender"
```

6. Confirm the scope before any live send:

```powershell
Test-ServicePrincipalAuthorization -Identity <client-id> -Resource repozitorium@jovogazdasag.eu
```

The project mailbox should be in scope. Another mailbox in the tenant should be out of scope.

Permission changes can take from 30 minutes to 2 hours to apply. `Test-ServicePrincipalAuthorization` bypasses that cache.

## Local preview

Keep `PREVIEW_MODE=1`. Messages stay in `/preview/mailbox` and are not sent.
