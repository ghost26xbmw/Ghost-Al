package com.ghostai.assistant.auth

import android.content.Context
import androidx.credentials.CredentialManager
import androidx.credentials.GetCredentialRequest
import com.ghostai.assistant.data.security.SecureStorage
import com.google.android.libraries.identity.googleid.GetGoogleIdOption
import com.google.android.libraries.identity.googleid.GoogleIdTokenCredential
import com.google.firebase.FirebaseApp
import com.google.firebase.FirebaseOptions
import com.google.firebase.auth.FirebaseAuth
import com.google.firebase.auth.GoogleAuthProvider
import kotlinx.coroutines.suspendCancellableCoroutine
import kotlin.coroutines.resume
import kotlin.coroutines.resumeWithException

/**
 * Credential Manager + Firebase Auth ile güvenli Google Oturumu açar.
 * Yapay zeka API anahtarı içermez; yalnızca arka uç proxy doğrulaması için Firebase ID Token alır.
 */
object GoogleSignInHelper {

    // Projenin firebase-applet-config.json içindeki herkese açık istemci yapılandırması
    private const val FIREBASE_PROJECT_ID = "robotic-enterprise-1kpm1"
    private const val FIREBASE_APP_ID = "1:923822685214:web:aef2bacdf630158bb5020f"
    private const val FIREBASE_API_KEY = "AIzaSyC3sq8sHbIBslGe_82nt8sC88Be3Q2tZrc"
    private const val WEB_CLIENT_ID =
        "923822685214-htcqfl7lta2kc9c80b7v1ucmh1e6co3h.apps.googleusercontent.com"

    fun ensureFirebaseInitialized(context: Context): FirebaseAuth {
        val appContext = context.applicationContext
        if (FirebaseApp.getApps(appContext).isEmpty()) {
            val options = FirebaseOptions.Builder()
                .setProjectId(FIREBASE_PROJECT_ID)
                .setApplicationId(FIREBASE_APP_ID)
                .setApiKey(FIREBASE_API_KEY)
                .build()
            FirebaseApp.initializeApp(appContext, options)
        }
        return FirebaseAuth.getInstance()
    }

    suspend fun signInWithGoogle(
        activityContext: Context,
        secureStorage: SecureStorage,
    ): Result<String> = runCatching {
        val auth = ensureFirebaseInitialized(activityContext)
        val credentialManager = CredentialManager.create(activityContext)

        val googleIdOption = GetGoogleIdOption.Builder()
            .setFilterByAuthorizedAccounts(false)
            .setServerClientId(WEB_CLIENT_ID)
            .setAutoSelectEnabled(false)
            .build()

        val request = GetCredentialRequest.Builder()
            .addCredentialOption(googleIdOption)
            .build()

        val result = credentialManager.getCredential(
            request = request,
            context = activityContext,
        )
        val googleCred = GoogleIdTokenCredential.createFrom(result.credential.data)
        val firebaseCred = GoogleAuthProvider.getCredential(googleCred.idToken, null)

        val authResult = suspendCancellableCoroutine { cont ->
            auth.signInWithCredential(firebaseCred)
                .addOnSuccessListener { cont.resume(it) }
                .addOnFailureListener { cont.resumeWithException(it) }
        }

        val fbUser = authResult.user ?: error("Google hesabı doğrulanamadı.")
        val idToken = suspendCancellableCoroutine { cont ->
            fbUser.getIdToken(true)
                .addOnSuccessListener { res -> cont.resume(res.token.orEmpty()) }
                .addOnFailureListener { cont.resumeWithException(it) }
        }
        require(idToken.isNotBlank()) { "Oturum jetonu alınamadı." }

        val email = fbUser.email ?: googleCred.id
        secureStorage.saveSession(idToken = idToken, email = email)
        email
    }

    fun signOut(context: Context, secureStorage: SecureStorage) {
        runCatching { ensureFirebaseInitialized(context).signOut() }
        secureStorage.clearSession()
    }
}
